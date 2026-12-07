"""Typed configuration objects.

The actual values live in the CONFIGURATION block at the top of ``app.py`` (as the
team spec requires); these dataclasses only give them a shape so that every module
receives exactly the settings it needs.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path


@dataclass(frozen=True)
class Calibration:
    """Dead-reckoning calibration, measured on the demo floor at ``speed_pwm``."""

    ms_per_cm_linear: float          # ms to drive 1 cm forward/backward
    ms_per_cm_strafe: float          # ms to strafe 1 cm sideways (Mecanum)
    ms_per_degree_rot: float         # ms to rotate 1 degree in place
    speed_pwm: int = 160             # fixed PWM used for every movement (0..255)
    min_duration_ms: int = 100       # Contract 2 lower bound
    max_duration_ms: int = 10_000    # Contract 2 upper bound (longer moves are split)
    heading_tolerance_deg: float = 3.0
    position_tolerance_cm: float = 2.0

    def __post_init__(self) -> None:
        for name in ("ms_per_cm_linear", "ms_per_cm_strafe", "ms_per_degree_rot"):
            if getattr(self, name) <= 0:
                raise ValueError(f"Calibration.{name} must be > 0")
        if not 0 <= self.speed_pwm <= 255:
            raise ValueError("Calibration.speed_pwm must be within 0..255")
        if not 0 < self.min_duration_ms <= self.max_duration_ms:
            raise ValueError("Calibration duration bounds are inconsistent")


@dataclass(frozen=True)
class MapConfig:
    """Physical demo area, origin (0, 0) in the start corner, units = cm."""

    width_cm: float = 100.0   # X axis (strafe direction at heading 0)
    height_cm: float = 150.0  # Y axis (forward direction at heading 0)


@dataclass(frozen=True)
class Esp32Config:
    """How the laptop reaches the ESP32 bridge (Contract 2)."""

    # Tried in order; the first one that accepts a TCP connection is remembered.
    # Put the mDNS name first and the hotspot-assigned IP second as a fallback.
    base_urls: tuple[str, ...] = ("http://threecore.local",)
    connect_timeout_s: float = 3.0
    # /move blocks until the Arduino ACKs, so the read timeout is
    # duration_ms/1000 + response_margin_s.
    response_margin_s: float = 4.0
    stop_timeout_s: float = 2.0
    # Used only when the ESP32 does not report `elapsed_ms` after an obstacle stop:
    # elapsed is then estimated as (measured round-trip - ack_latency_ms).
    ack_latency_ms: int = 150


@dataclass(frozen=True)
class SimulationConfig:
    """Behaviour of the simulated robot (SIMULATE_ROBOT = True)."""

    time_scale: float = 1.0               # 1.0 = real time, 0 = instant (tests)
    obstacle_probability: float = 0.0     # random obstacle chance per FWD segment
    obstacle_at_fraction: float = 0.5     # where in the segment the obstacle appears


@dataclass(frozen=True)
class LlmConfig:
    """Gemini settings."""

    api_key: str = "AQ.Ab8RN6JZ7E1Z9mJ-8_KnA1EF622CGt5tIYUEGQAWdBLElI0vXg"
    model: str = "gemini-3.8-flash"
    api_base: str = "https://generativelanguage.googleapis.com/v1beta"
    timeout_s: float = 20.0
    temperature: float = 0.4
    max_history_turns: int = 6            # user+model pairs sent back as context
    max_reply_words: int = 120            # replies are spoken by TTS -> keep short


@dataclass(frozen=True)
class AppConfig:
    simulate_robot: bool
    calibration: Calibration
    map: MapConfig
    esp32: Esp32Config
    simulation: SimulationConfig
    llm: LlmConfig
    data_path: Path
    gestures_enabled: bool = True
    progress_interval_s: float = 0.2      # how often the map gets interpolated poses
    session_ttl_s: float = 2 * 3600
    max_sessions: int = 500
    max_message_chars: int = 1000
    extra: dict = field(default_factory=dict)
