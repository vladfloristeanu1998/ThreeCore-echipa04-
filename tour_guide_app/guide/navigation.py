"""Dead-reckoning math (no I/O).

Coordinate system (matches the 2D map):
    * origin (0, 0) = start corner, units = cm
    * +Y = "forward" when heading is 0 deg, +X = "right" when heading is 0 deg
    * heading_deg is counter-clockwise positive, normalised to (-180, 180]
      -> ROT_L (counter-clockwise) increases it, ROT_R decreases it.

Robot-frame unit vectors for heading t:
    forward = (-sin t, cos t)        right = (cos t, sin t)
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from enum import Enum

from .config import Calibration


class Action(str, Enum):
    FWD = "FWD"
    BACK = "BACK"
    LEFT = "LEFT"
    RIGHT = "RIGHT"
    ROT_L = "ROT_L"
    ROT_R = "ROT_R"
    STOP = "STOP"


LINEAR_ACTIONS = frozenset({Action.FWD, Action.BACK})
STRAFE_ACTIONS = frozenset({Action.LEFT, Action.RIGHT})
ROTATION_ACTIONS = frozenset({Action.ROT_L, Action.ROT_R})
MOTION_ACTIONS = LINEAR_ACTIONS | STRAFE_ACTIONS | ROTATION_ACTIONS


@dataclass(frozen=True)
class Pose:
    x: float = 0.0
    y: float = 0.0
    heading_deg: float = 0.0

    def as_dict(self) -> dict[str, float]:
        return {
            "x_cm": round(self.x, 1),
            "y_cm": round(self.y, 1),
            "heading_deg": round(normalize_angle(self.heading_deg), 1),
        }


@dataclass(frozen=True)
class Segment:
    """One Contract-2 command: POST /move {action, speed, duration_ms}."""

    action: Action
    duration_ms: int
    speed: int

    def as_payload(self) -> dict[str, object]:
        return {"action": self.action.value, "speed": self.speed, "duration_ms": self.duration_ms}


def normalize_angle(deg: float) -> float:
    """Map any angle to (-180, 180]."""
    deg = math.fmod(deg, 360.0)
    if deg <= -180.0:
        deg += 360.0
    elif deg > 180.0:
        deg -= 360.0
    return deg


def ms_per_unit(action: Action, cal: Calibration) -> float:
    """ms per cm (linear/strafe) or ms per degree (rotation)."""
    if action in LINEAR_ACTIONS:
        return cal.ms_per_cm_linear
    if action in STRAFE_ACTIONS:
        return cal.ms_per_cm_strafe
    if action in ROTATION_ACTIONS:
        return cal.ms_per_degree_rot
    raise ValueError(f"{action} is not a motion action")


def segments_for(action: Action, amount: float, cal: Calibration, speed: int | None = None) -> list[Segment]:
    """Convert "move `amount` cm / rotate `amount` deg" into Contract-2 segments.

    * Moves shorter than half the minimum duration are skipped (noise).
    * Moves between half and the full minimum are rounded up to the minimum.
    * Moves longer than ``max_duration_ms`` are split into equal chunks.
    """
    if action not in MOTION_ACTIONS:
        raise ValueError(f"{action} is not a motion action")
    if amount < 0:
        raise ValueError("amount must be >= 0 (direction is given by the action)")
    speed = cal.speed_pwm if speed is None else speed
    total_ms = amount * ms_per_unit(action, cal)
    return segments_for_duration(action, total_ms, cal, speed)


def segments_for_duration(action: Action, total_ms: float, cal: Calibration, speed: int) -> list[Segment]:
    total = int(round(total_ms))
    if total < cal.min_duration_ms / 2:
        return []
    total = max(total, cal.min_duration_ms)
    chunks = math.ceil(total / cal.max_duration_ms)
    base, remainder = divmod(total, chunks)
    return [Segment(action, base + (1 if i < remainder else 0), speed) for i in range(chunks)]


def plan_route(pose: Pose, target_x: float, target_y: float, cal: Calibration) -> list[Segment]:
    """Plan: (1) rotate back to heading 0, (2) drive along Y, (3) strafe along X.

    Re-aligning to heading 0 first keeps the plan simple and stops rotation
    errors from accumulating after manual ROT_L/ROT_R commands.
    """
    segments: list[Segment] = []

    heading = normalize_angle(pose.heading_deg)
    if abs(heading) > cal.heading_tolerance_deg:
        # heading > 0 means we are turned counter-clockwise -> rotate clockwise.
        rot = Action.ROT_R if heading > 0 else Action.ROT_L
        segments += segments_for(rot, abs(heading), cal)

    dy = target_y - pose.y
    if abs(dy) > cal.position_tolerance_cm:
        segments += segments_for(Action.FWD if dy > 0 else Action.BACK, abs(dy), cal)

    dx = target_x - pose.x
    if abs(dx) > cal.position_tolerance_cm:
        segments += segments_for(Action.RIGHT if dx > 0 else Action.LEFT, abs(dx), cal)

    return segments


def apply_motion(pose: Pose, action: Action, elapsed_ms: float, cal: Calibration) -> Pose:
    """New pose after running `action` for `elapsed_ms` (dead reckoning)."""
    if action is Action.STOP or elapsed_ms <= 0:
        return pose
    amount = elapsed_ms / ms_per_unit(action, cal)
    t = math.radians(pose.heading_deg)
    fwd = (-math.sin(t), math.cos(t))
    right = (math.cos(t), math.sin(t))

    if action is Action.FWD:
        return Pose(pose.x + fwd[0] * amount, pose.y + fwd[1] * amount, pose.heading_deg)
    if action is Action.BACK:
        return Pose(pose.x - fwd[0] * amount, pose.y - fwd[1] * amount, pose.heading_deg)
    if action is Action.RIGHT:
        return Pose(pose.x + right[0] * amount, pose.y + right[1] * amount, pose.heading_deg)
    if action is Action.LEFT:
        return Pose(pose.x - right[0] * amount, pose.y - right[1] * amount, pose.heading_deg)
    if action is Action.ROT_L:
        return Pose(pose.x, pose.y, normalize_angle(pose.heading_deg + amount))
    if action is Action.ROT_R:
        return Pose(pose.x, pose.y, normalize_angle(pose.heading_deg - amount))
    raise ValueError(f"Unhandled action {action}")


def estimate_plan_ms(segments: list[Segment]) -> int:
    return sum(s.duration_ms for s in segments)
