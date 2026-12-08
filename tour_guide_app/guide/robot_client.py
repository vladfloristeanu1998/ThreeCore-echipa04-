"""Transport layer to the robot.

``Esp32RobotClient``     real hardware, Contract 2 (HTTP JSON to the ESP32 bridge)
``SimulatedRobotClient`` same interface, no hardware (SIMULATE_ROBOT = True)

Both return a ``MoveResult`` whose ``elapsed_ms`` is what the controller feeds
into dead reckoning, so the map stays correct after obstacle or STOP interrupts.
"""

from __future__ import annotations

import asyncio
import logging
import random
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass
from enum import Enum
from typing import Any

import httpx

from .config import Esp32Config, SimulationConfig
from .navigation import Action, Segment

log = logging.getLogger(__name__)


class MoveStatus(str, Enum):
    OK = "OK"
    OBSTACLE = "OBSTACLE"
    ROLLOVER = "ROLLOVER"   # robot tipped over (tilt switch): motors stopped / move refused
    ERROR = "ERR"


@dataclass(frozen=True)
class MoveResult:
    status: MoveStatus
    executed: str
    obstacle_detected: bool
    elapsed_ms: int                 # how long the motors actually ran
    elapsed_source: str             # "device" | "assumed_full" | "measured" | "simulated"
    detail: str = ""


class RobotCommError(Exception):
    """The command may or may not have reached the robot (network/timeout/bad reply)."""

    def __init__(self, message: str, *, maybe_executed: bool) -> None:
        super().__init__(message)
        self.maybe_executed = maybe_executed


class RobotClient(ABC):
    name: str = "robot"

    @abstractmethod
    async def move(self, segment: Segment) -> MoveResult: ...

    @abstractmethod
    async def stop(self) -> bool:
        """Best-effort emergency stop. Must never raise."""

    @abstractmethod
    async def status(self) -> dict[str, Any]: ...

    async def distance(self) -> int | None:
        """Ultrasonic reading in cm (-1 = nothing in range), None if the robot did not answer."""
        return None

    async def aclose(self) -> None:  # pragma: no cover - default no-op
        return None


# --------------------------------------------------------------------------- ESP32
class Esp32RobotClient(RobotClient):
    """HTTP client for the ESP32 bridge.

    Contract 2:  POST /move {"action","speed","duration_ms"}
                 -> 200 {"status":"OK"|"OBSTACLE"|"ERR","executed":..,"obstacle_detected":..}
    Optional extension understood here: "elapsed_ms" (int) in the reply.
    """

    name = "esp32"

    def __init__(self, cfg: Esp32Config, transport: httpx.AsyncBaseTransport | None = None) -> None:
        if not cfg.base_urls:
            raise ValueError("Esp32Config.base_urls is empty")
        self._cfg = cfg
        self._urls = [u.rstrip("/") for u in cfg.base_urls]
        self._active = 0
        self._client = httpx.AsyncClient(transport=transport, headers={"Connection": "close"})

    @property
    def active_url(self) -> str:
        return self._urls[self._active]

    async def _request(self, method: str, path: str, *, json: Any = None, read_timeout: float) -> httpx.Response:
        """Send to the active URL; on *connection* failure try the next ones.

        Only failures where the request provably never reached the ESP32
        (DNS / TCP connect) are retried, so a move is never sent twice.
        """
        timeout = httpx.Timeout(connect=self._cfg.connect_timeout_s, read=read_timeout, write=5.0, pool=5.0)
        order = list(range(self._active, len(self._urls))) + list(range(0, self._active))
        last_exc: Exception | None = None
        for idx in order:
            url = self._urls[idx] + path
            try:
                resp = await self._client.request(method, url, json=json, timeout=timeout)
            except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
                log.warning("ESP32 unreachable at %s: %s", url, exc)
                last_exc = exc
                continue
            except httpx.TimeoutException as exc:
                raise RobotCommError(f"ESP32 did not answer {path} in time", maybe_executed=True) from exc
            except httpx.HTTPError as exc:
                raise RobotCommError(f"HTTP error talking to ESP32: {exc}", maybe_executed=True) from exc
            if idx != self._active:
                log.info("Switching ESP32 address to %s", self._urls[idx])
                self._active = idx
            return resp
        raise RobotCommError(f"ESP32 unreachable ({', '.join(self._urls)}): {last_exc}", maybe_executed=False)

    async def move(self, segment: Segment) -> MoveResult:
        read_timeout = segment.duration_ms / 1000 + self._cfg.response_margin_s
        started = time.monotonic()
        resp = await self._request("POST", "/move", json=segment.as_payload(), read_timeout=read_timeout)
        measured_ms = (time.monotonic() - started) * 1000

        try:
            data = resp.json()
        except ValueError as exc:
            raise RobotCommError(
                f"ESP32 returned non-JSON reply (HTTP {resp.status_code})", maybe_executed=True
            ) from exc
        if not isinstance(data, dict):
            raise RobotCommError("ESP32 reply is not a JSON object", maybe_executed=True)

        raw_status = str(data.get("status", "")).upper()
        if raw_status == "ROLLOVER":
            elapsed, source = self._elapsed(data, MoveStatus.OBSTACLE, segment, measured_ms)
            return MoveResult(MoveStatus.ROLLOVER, str(data.get("executed", segment.action.value)), False,
                              elapsed, source, detail="rolled_over")
        if raw_status == "OK":
            status = MoveStatus.OK
        elif raw_status == "OBSTACLE" or data.get("obstacle_detected") is True:
            status = MoveStatus.OBSTACLE
        else:
            # "ERR", unknown values and HTTP 4xx/5xx all mean: command rejected.
            return MoveResult(MoveStatus.ERROR, str(data.get("executed", segment.action.value)), False, 0,
                              "device", detail=str(data.get("detail") or data.get("error") or f"HTTP {resp.status_code}"))

        elapsed, source = self._elapsed(data, status, segment, measured_ms)
        return MoveResult(status, str(data.get("executed", segment.action.value)),
                          status is MoveStatus.OBSTACLE, elapsed, source)

    def _elapsed(self, data: dict, status: MoveStatus, segment: Segment, measured_ms: float) -> tuple[int, str]:
        reported = data.get("elapsed_ms")
        if isinstance(reported, (int, float)) and not isinstance(reported, bool) and reported >= 0:
            return int(min(reported, segment.duration_ms)), "device"
        if status is MoveStatus.OK:
            return segment.duration_ms, "assumed_full"
        # Obstacle without a reported time: estimate from the round trip.
        est = measured_ms - self._cfg.ack_latency_ms
        return int(max(0, min(segment.duration_ms, est))), "measured"

    async def stop(self) -> bool:
        try:
            resp = await self._request("POST", "/stop", json={}, read_timeout=self._cfg.stop_timeout_s)
            return resp.status_code == 200
        except Exception as exc:  # noqa: BLE001 - stop must never raise
            log.error("STOP request failed: %s", exc)
            return False

    async def status(self) -> dict[str, Any]:
        try:
            resp = await self._request("GET", "/status", read_timeout=self._cfg.stop_timeout_s)
            body = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else resp.text
            return {"reachable": resp.status_code == 200, "url": self.active_url, "device": body}
        except Exception as exc:  # noqa: BLE001
            return {"reachable": False, "url": self.active_url, "error": str(exc)}

    async def distance(self) -> int | None:
        """GET /distance: also proves that the ESP32 <-> Arduino link works."""
        try:
            resp = await self._request("GET", "/distance", read_timeout=self._cfg.stop_timeout_s)
            data = resp.json()
            return int(data["distance_cm"]) if resp.status_code == 200 else None
        except Exception:  # noqa: BLE001
            return None

    async def aclose(self) -> None:
        await self._client.aclose()


# ----------------------------------------------------------------------- Simulator
class SimulatedRobotClient(RobotClient):
    """Behaves like the real robot, timing included, without hardware."""

    name = "simulator"

    def __init__(self, cfg: SimulationConfig, rng: random.Random | None = None) -> None:
        self._cfg = cfg
        self._rng = rng or random.Random()
        self._stop_event: asyncio.Event | None = None
        self._force_obstacle = False
        self.rolled_over = False            # simulated tilt switch
        self._rollover_hit = False
        self.history: list[Segment] = []   # handy for tests / debugging

    def trigger_obstacle(self) -> None:
        """Next (or current) FWD segment will report an obstacle."""
        self._force_obstacle = True

    def set_rolled_over(self, rolled: bool) -> None:
        """Simulate the tilt switch: tipping over stops a running move (like the Arduino)."""
        if rolled and not self.rolled_over:
            self._rollover_hit = True
            self._event().set()
        self.rolled_over = rolled

    def _event(self) -> asyncio.Event:
        if self._stop_event is None:
            self._stop_event = asyncio.Event()
        return self._stop_event

    async def move(self, segment: Segment) -> MoveResult:
        self.history.append(segment)
        if segment.action is Action.STOP:
            await self.stop()
            return MoveResult(MoveStatus.OK, "STOP", False, 0, "simulated")

        if self.rolled_over:
            return MoveResult(MoveStatus.ROLLOVER, segment.action.value, False, 0, "simulated", detail="rolled_over")
        stop_event = self._event()
        stop_event.clear()
        self._rollover_hit = False

        obstacle = segment.action is Action.FWD and (
            self._force_obstacle or self._rng.random() < self._cfg.obstacle_probability
        )
        run_ms = segment.duration_ms * (self._cfg.obstacle_at_fraction if obstacle else 1.0)
        if obstacle:
            self._force_obstacle = False

        scale = max(self._cfg.time_scale, 0.0)
        started = time.monotonic()
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=run_ms * scale / 1000)
        except asyncio.TimeoutError:
            # Ran to completion (or until the simulated obstacle).
            if obstacle:
                return MoveResult(MoveStatus.OBSTACLE, segment.action.value, True, int(run_ms), "simulated")
            return MoveResult(MoveStatus.OK, segment.action.value, False, segment.duration_ms, "simulated")

        # STOP (or a simulated roll-over) arrived while moving.
        wall_ms = (time.monotonic() - started) * 1000
        elapsed = int(min(run_ms, wall_ms / scale)) if scale > 0 else 0
        if self._rollover_hit:
            self._rollover_hit = False
            return MoveResult(MoveStatus.ROLLOVER, segment.action.value, False, elapsed, "simulated", detail="rolled_over")
        return MoveResult(MoveStatus.OK, segment.action.value, False, elapsed, "simulated", detail="stopped")

    async def stop(self) -> bool:
        self._event().set()
        return True

    async def status(self) -> dict[str, Any]:
        return {"reachable": True, "url": "simulator", "device": {"mode": "simulated", "rolled_over": self.rolled_over}}
