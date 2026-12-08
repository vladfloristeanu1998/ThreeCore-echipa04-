"""Robot controller: owns the dead-reckoning pose and the `is_moving` lock.

Concurrency model
-----------------
* FastAPI runs every request on one asyncio event loop, so many phones can talk
  at once, but only ONE movement plan may run at a time.
* ``_claim()`` is synchronous and atomic (no ``await`` between check and set),
  guarded additionally by a threading.Lock, so two simultaneous requests can
  never both start moving. The loser gets ``RobotBusyError`` -> "robot is busy".
* STOP never needs the lock: it is always accepted and interrupts the plan.
* Plans run as background tasks; the HTTP request returns immediately and the
  progress is pushed to every browser through the EventBus (SSE).
"""

from __future__ import annotations

import asyncio
import logging
import threading
import time
from dataclasses import dataclass
from enum import Enum
from typing import Any

from .config import Calibration, MapConfig
from .events import EventBus
from .knowledge import Exhibit
from .messages import both
from .navigation import (
    MOTION_ACTIONS,
    Action,
    Pose,
    Segment,
    apply_motion,
    estimate_plan_ms,
    plan_route,
    segments_for,
    segments_for_duration,
)
from .robot_client import MoveStatus, RobotClient, RobotCommError

log = logging.getLogger(__name__)


class RobotBusyError(Exception):
    """Another movement plan is already running."""


class RobotRolledOverError(RobotBusyError):
    """The robot is tipped over (tilt switch): no movement until it is back on its wheels."""


class Gesture(str, Enum):
    NONE = "NONE"
    NOD = "NOD"        # small rotate right/left, "yes"
    WIGGLE = "WIGGLE"  # left-right-left shake, "excited" (kids mode)


# Net-zero rotations so a gesture never changes the robot's position.
_GESTURES: dict[Gesture, list[tuple[Action, float]]] = {
    Gesture.NOD: [(Action.ROT_R, 15), (Action.ROT_L, 15)],
    Gesture.WIGGLE: [(Action.ROT_L, 20), (Action.ROT_R, 40), (Action.ROT_L, 20)],
}


class Outcome(str, Enum):
    COMPLETED = "completed"
    OBSTACLE = "obstacle"
    ROLLOVER = "rollover"
    STOPPED = "stopped"
    ERROR = "error"


@dataclass
class PlanInfo:
    """Returned to the caller when a plan is accepted."""

    kind: str
    segments: list[Segment]
    estimated_ms: int
    target_exhibit_id: str | None = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "target_exhibit_id": self.target_exhibit_id,
            "estimated_ms": self.estimated_ms,
            "segments": [s.as_payload() for s in self.segments],
        }


class RobotController:
    def __init__(
        self,
        client: RobotClient,
        calibration: Calibration,
        map_cfg: MapConfig,
        bus: EventBus,
        start_pose: Pose | None = None,
        progress_interval_s: float = 0.2,
        gestures_enabled: bool = True,
    ) -> None:
        self.client = client
        self.cal = calibration
        self.map = map_cfg
        self.bus = bus
        self.start_pose = start_pose or Pose()
        self.pose = self.start_pose
        self.progress_interval_s = progress_interval_s
        self.gestures_enabled = gestures_enabled

        self._claim_lock = threading.Lock()
        self.is_moving = False
        self.current_kind: str | None = None
        self.current_action: Action | None = None
        self.target_exhibit_id: str | None = None
        self.last_outcome: str | None = None
        self.pose_confident = True
        self.last_error: str | None = None
        self._stop_requested = False
        self._tasks: set[asyncio.Task] = set()
        self.rolled_over = False            # from the tilt switch (robot tipped over)

    # ------------------------------------------------------------------ state
    def snapshot(self) -> dict[str, Any]:
        p = self.pose
        return {
            "pose": p.as_dict(),
            "is_moving": self.is_moving,
            "current_kind": self.current_kind,
            "current_action": self.current_action.value if self.current_action else None,
            "target_exhibit_id": self.target_exhibit_id,
            "last_outcome": self.last_outcome,
            "pose_confident": self.pose_confident,
            "in_bounds": 0 <= p.x <= self.map.width_cm and 0 <= p.y <= self.map.height_cm,
            "last_error": self.last_error,
            "rolled_over": self.rolled_over,
            "transport": self.client.name,
        }

    def _publish(self, event_type: str, **extra: Any) -> None:
        self.bus.publish({"type": event_type, "ts": time.time(), "state": self.snapshot(), **extra})

    # ------------------------------------------------------------ the lock
    def _claim(self, kind: str, target_exhibit_id: str | None = None) -> None:
        with self._claim_lock:
            if self.rolled_over:
                raise RobotRolledOverError("rolled_over")
            if self.is_moving:
                raise RobotBusyError(self.current_kind or "moving")
            self.is_moving = True
            self.current_kind = kind
            self.target_exhibit_id = target_exhibit_id
            self._stop_requested = False

    def _release(self) -> None:
        with self._claim_lock:
            self.is_moving = False
            self.current_kind = None
            self.current_action = None
            self.target_exhibit_id = None

    # ------------------------------------------------------------ public API
    def start_navigation(self, exhibit: Exhibit) -> PlanInfo | None:
        """Start driving to an exhibit. Returns None if already there.

        Raises RobotBusyError if another plan is running (RobotRolledOverError if tipped over).
        """
        if self.rolled_over:
            raise RobotRolledOverError("rolled_over")
        if self.is_moving:
            raise RobotBusyError(self.current_kind or "moving")
        segments = plan_route(self.pose, exhibit.coords_cm.x, exhibit.coords_cm.y, self.cal)
        if not segments:
            return None
        info = PlanInfo("navigate", segments, estimate_plan_ms(segments), exhibit.id)
        self._launch(info, arrival_name=exhibit.nume)
        return info

    def start_manual(self, action: Action, amount: float | None = None, duration_ms: int | None = None,
                     speed: int | None = None) -> PlanInfo | None:
        """Direct command: `amount` cm (linear/strafe) or degrees (rotation), or raw `duration_ms`."""
        if action not in MOTION_ACTIONS:
            raise ValueError(f"{action.value} is not a motion action")
        speed = self.cal.speed_pwm if speed is None else speed
        if duration_ms is not None:
            segments = segments_for_duration(action, duration_ms, self.cal, speed)
        elif amount is not None:
            segments = segments_for(action, amount, self.cal, speed)
        else:
            raise ValueError("Provide either amount or duration_ms")
        if not segments:
            return None
        info = PlanInfo("manual", segments, estimate_plan_ms(segments))
        self._launch(info)
        return info

    def start_gesture(self, gesture: Gesture) -> PlanInfo | None:
        if gesture is Gesture.NONE or not self.gestures_enabled:
            return None
        segments: list[Segment] = []
        for action, degrees in _GESTURES[gesture]:
            segments += segments_for(action, degrees, self.cal)
        info = PlanInfo(f"gesture:{gesture.value}", segments, estimate_plan_ms(segments))
        self._launch(info)
        return info

    async def stop(self) -> bool:
        """Always allowed. Interrupts the running plan and halts the motors."""
        self._stop_requested = True
        ok = await self.client.stop()
        self._publish("stop_requested", ok=ok, message=both("stopped"))
        return ok

    def set_rolled_over(self, rolled: bool) -> None:
        """Roll-over state from the robot (tilt switch). Tells every phone when it changes."""
        if rolled == self.rolled_over:
            return
        self.rolled_over = rolled
        if rolled:
            self._stop_requested = True      # a running plan must not continue with its next segment
            self._publish("rollover", message=both("rollover"))
        else:
            self._publish("upright", message=both("upright"))

    def reset_pose(self, pose: Pose | None = None) -> None:
        """Re-sync dead reckoning after the robot is physically placed at a known spot."""
        if self.is_moving:
            raise RobotBusyError(self.current_kind or "moving")
        self.pose = pose or self.start_pose
        self.pose_confident = True
        self.last_error = None
        self.last_outcome = None
        self._publish("pose_reset")

    async def shutdown(self) -> None:
        if self.is_moving:
            await self.stop()
        for task in list(self._tasks):
            task.cancel()
        if self._tasks:
            await asyncio.gather(*self._tasks, return_exceptions=True)

    async def wait_idle(self) -> None:
        """Await all running plans (used by tests)."""
        while self._tasks:
            await asyncio.gather(*list(self._tasks), return_exceptions=True)

    # ------------------------------------------------------------ execution
    def _launch(self, info: PlanInfo, arrival_name: str | None = None) -> None:
        self._claim(info.kind, info.target_exhibit_id)   # may raise RobotBusyError
        try:
            task = asyncio.get_running_loop().create_task(self._run_plan(info, arrival_name))
        except Exception:
            self._release()
            raise
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        self._publish("plan_started", plan=info.as_dict())

    async def _run_plan(self, info: PlanInfo, arrival_name: str | None) -> Outcome:
        outcome = Outcome.COMPLETED
        try:
            for index, segment in enumerate(info.segments):
                if self._stop_requested:
                    outcome = Outcome.STOPPED
                    break
                outcome = await self._run_segment(segment, index, len(info.segments))
                if outcome is not Outcome.COMPLETED:
                    break
                if self._stop_requested:
                    outcome = Outcome.STOPPED
                    break
        except asyncio.CancelledError:
            outcome = Outcome.STOPPED
            raise
        except Exception as exc:  # noqa: BLE001 - never leave the lock held
            log.exception("Plan crashed")
            outcome = Outcome.ERROR
            self.last_error = str(exc)
        finally:
            target = self.target_exhibit_id
            self.last_outcome = outcome.value
            self._release()
            extra: dict[str, Any] = {"outcome": outcome.value, "kind": info.kind}
            if outcome is Outcome.COMPLETED and target:
                extra.update(exhibit_id=target, message=both("arrived", name=arrival_name or target))
                self._publish("arrived", **extra)
            elif outcome is Outcome.OBSTACLE:
                self._publish("obstacle", message=both("obstacle"), **extra)
            elif outcome is Outcome.ROLLOVER:
                self.set_rolled_over(True)
                self._publish("plan_finished", **extra)
            elif outcome is Outcome.ERROR:
                self._publish("error", message=both("error"), error=self.last_error, **extra)
            else:
                self._publish("plan_finished", **extra)
        return outcome

    async def _run_segment(self, segment: Segment, index: int, total: int) -> Outcome:
        start_pose = self.pose
        self.current_action = segment.action
        self._publish("segment_started", segment=segment.as_payload(), index=index, total=total)

        ticker = asyncio.create_task(self._progress_ticker(start_pose, segment))
        try:
            result = await self.client.move(segment)
        except RobotCommError as exc:
            self.last_error = str(exc)
            if exc.maybe_executed:
                # Unknown how far it went -> keep the planned end pose but flag it.
                self.pose = apply_motion(start_pose, segment.action, segment.duration_ms, self.cal)
                self.pose_confident = False
            log.error("Segment %s failed: %s", segment.as_payload(), exc)
            return Outcome.ERROR
        finally:
            ticker.cancel()

        self.pose = apply_motion(start_pose, segment.action, result.elapsed_ms, self.cal)
        if result.elapsed_source == "measured":
            self.pose_confident = False  # estimated from timing, not reported by the robot
        log.info("Segment %s -> %s (%d ms, %s)", segment.as_payload(), result.status.value,
                 result.elapsed_ms, result.elapsed_source)

        if result.status is MoveStatus.ERROR:
            self.last_error = f"Robot rejected {segment.action.value}: {result.detail}"
            return Outcome.ERROR
        if result.status is MoveStatus.OBSTACLE:
            return Outcome.OBSTACLE
        if result.status is MoveStatus.ROLLOVER:
            return Outcome.ROLLOVER
        return Outcome.COMPLETED

    async def _progress_ticker(self, start_pose: Pose, segment: Segment) -> None:
        """Interpolated poses while a segment runs, so the map marker moves smoothly."""
        if self.progress_interval_s <= 0:
            return
        started = time.monotonic()
        try:
            while True:
                await asyncio.sleep(self.progress_interval_s)
                elapsed = min((time.monotonic() - started) * 1000, segment.duration_ms)
                estimate = apply_motion(start_pose, segment.action, elapsed, self.cal)
                self.bus.publish({"type": "progress", "ts": time.time(), "estimated_pose": estimate.as_dict(),
                                  "state": self.snapshot()})
        except asyncio.CancelledError:
            pass
