"""ThreeCore Smart Tour Guide — FastAPI backend (Tier 3).

Run (from the tour_guide_app folder):
    python app.py
Then open from any phone on the same hotspot:
    https://<LAPTOP_IP>:5443   (voice input works; accept the certificate warning once)
    http://<LAPTOP_IP>:5000    (text only: phones block the microphone on plain HTTP)
QR code for the jury (show it on the laptop screen): http://localhost:5000/qr
Interactive API docs: http://localhost:5000/docs

Single process only (do NOT use --workers > 1): robot pose and the
`is_moving` lock live in memory.
"""

from __future__ import annotations

import asyncio
import io
import json
import logging
import os
import socket
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")


def _env_bool(name: str, default: bool) -> bool:
    value = os.getenv(name)
    return default if value is None else value.strip().lower() in {"1", "true", "yes", "on"}


def _env_float(name: str, default: float) -> float:
    value = os.getenv(name)
    return default if value in (None, "") else float(value)


# =============================================================================
# CONFIGURATION — edit here (values can also be overridden from .env)
# =============================================================================
# False = drive the real robot through the ESP32 (default); True = virtual robot, no hardware
SIMULATE_ROBOT = _env_bool("SIMULATE_ROBOT", False)

# --- Dead-reckoning calibration (measure on the demo floor at SPEED_PWM!) -----
# PLACEHOLDER VALUES: drive e.g. 2000 ms with POST /api/robot/manual
# {"action": "FWD", "duration_ms": 2000}, measure the distance, divide.
SPEED_PWM = int(_env_float("SPEED_PWM", 160))
MS_PER_CM_LINEAR = _env_float("MS_PER_CM_LINEAR", 25.0)    # ms per 1 cm FWD/BACK
MS_PER_CM_STRAFE = _env_float("MS_PER_CM_STRAFE", 30.0)    # ms per 1 cm LEFT/RIGHT
MS_PER_DEGREE_ROT = _env_float("MS_PER_DEGREE_ROT", 6.0)   # ms per 1 degree ROT_L/ROT_R

# --- Demo floor (origin = start corner, robot faces +Y at start) --------------
MAP_WIDTH_CM = _env_float("MAP_WIDTH_CM", 100.0)    # X
MAP_HEIGHT_CM = _env_float("MAP_HEIGHT_CM", 150.0)  # Y

# --- ESP32 bridge: mDNS name first, hotspot IP as fallback (comma-separated) --
ESP32_URLS = tuple(u.strip() for u in os.getenv("ESP32_URLS", "http://threecore.local").split(",") if u.strip())

# --- Gemini --------------------------------------------------------------------
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.8-flash")

# --- Web server ----------------------------------------------------------------
HOST = os.getenv("HOST", "0.0.0.0")
PORT = int(_env_float("PORT", 5000))                  # plain HTTP (text chat, map)
HTTPS_ENABLED = _env_bool("HTTPS_ENABLED", True)      # phones need HTTPS for the mic
HTTPS_PORT = int(_env_float("HTTPS_PORT", 5443))
# Leave empty to auto-generate a self-signed certificate in tour_guide_app/certs/
SSL_CERTFILE = os.getenv("SSL_CERTFILE", "")
SSL_KEYFILE = os.getenv("SSL_KEYFILE", "")

# --- Simulation ------------------------------------------------------------------
SIM_TIME_SCALE = _env_float("SIM_TIME_SCALE", 1.0)            # 0.5 = twice as fast
SIM_OBSTACLE_PROBABILITY = _env_float("SIM_OBSTACLE_PROBABILITY", 0.0)

GESTURES_ENABLED = _env_bool("GESTURES_ENABLED", True)
ROBOT_POLL_S = _env_float("ROBOT_POLL_S", 1.0)   # how often the robot's status (e.g. tipped over) is read
DATA_PATH = BASE_DIR / "data" / "patrimoniu.json"
STATIC_DIR = BASE_DIR / "static"
CERT_DIR = BASE_DIR / "certs"     # git-ignored: contains a private key
# =============================================================================

from guide.certs import ensure_certificate  # noqa: E402
from guide.config import (  # noqa: E402  (config above must be readable first)
    AppConfig,
    Calibration,
    Esp32Config,
    LlmConfig,
    MapConfig,
    SimulationConfig,
)
from guide.controller import RobotBusyError, RobotController  # noqa: E402
from guide.events import EventBus  # noqa: E402
from guide.knowledge import KnowledgeBase, Language, Profile, load_knowledge_base  # noqa: E402
from guide.llm import GeminiBrain, OfflineBrain, ResilientBrain  # noqa: E402
from guide.messages import both  # noqa: E402
from guide.navigation import MOTION_ACTIONS, Action, Pose  # noqa: E402
from guide.robot_client import Esp32RobotClient, RobotClient, SimulatedRobotClient  # noqa: E402
from guide.service import TourGuideService  # noqa: E402
from guide.sessions import SessionStore  # noqa: E402

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)-7s %(name)s: %(message)s")
log = logging.getLogger("tour_guide")


def build_config() -> AppConfig:
    return AppConfig(
        simulate_robot=SIMULATE_ROBOT,
        calibration=Calibration(
            ms_per_cm_linear=MS_PER_CM_LINEAR,
            ms_per_cm_strafe=MS_PER_CM_STRAFE,
            ms_per_degree_rot=MS_PER_DEGREE_ROT,
            speed_pwm=SPEED_PWM,
        ),
        map=MapConfig(width_cm=MAP_WIDTH_CM, height_cm=MAP_HEIGHT_CM),
        esp32=Esp32Config(base_urls=ESP32_URLS),
        simulation=SimulationConfig(time_scale=SIM_TIME_SCALE, obstacle_probability=SIM_OBSTACLE_PROBABILITY),
        llm=LlmConfig(api_key=GEMINI_API_KEY, model=GEMINI_MODEL),
        data_path=DATA_PATH,
        gestures_enabled=GESTURES_ENABLED,
    )


class Runtime:
    """Everything created at startup, shared by all requests."""

    def __init__(self, cfg: AppConfig) -> None:
        self.cfg = cfg
        self.kb: KnowledgeBase = load_knowledge_base(cfg.data_path, cfg.map)
        self.bus = EventBus()
        self.robot: RobotClient = (
            SimulatedRobotClient(cfg.simulation) if cfg.simulate_robot else Esp32RobotClient(cfg.esp32)
        )
        start = self.kb.muzeu.punct_start
        self.controller = RobotController(
            self.robot, cfg.calibration, cfg.map, self.bus,
            start_pose=Pose(start.x, start.y, start.orientare_grade),
            progress_interval_s=cfg.progress_interval_s,
            gestures_enabled=cfg.gestures_enabled,
        )
        primary = None
        if cfg.llm.api_key:
            primary = GeminiBrain(cfg.llm, self.kb)
        else:
            log.warning("GEMINI_API_KEY not set -> using the offline keyword brain only")
        self.brain = ResilientBrain(primary, OfflineBrain(self.kb))
        self.sessions = SessionStore(cfg.llm.max_history_turns, cfg.session_ttl_s, cfg.max_sessions)
        self.service = TourGuideService(self.kb, self.controller, self.brain, self.sessions)
        self.robot_link = "checking"

    async def aclose(self) -> None:
        await self.controller.shutdown()
        await self.robot.aclose()
        await self.brain.aclose()


async def _prune_sessions_forever(rt: Runtime) -> None:
    while True:
        await asyncio.sleep(600)
        removed = rt.sessions.prune()
        if removed:
            log.info("Pruned %d idle sessions", removed)


async def _check_robot_link(rt: Runtime) -> None:
    """At startup, say clearly whether the real robot (ESP32 + Arduino) answers."""
    if rt.cfg.simulate_robot:
        log.warning("SIMULATE_ROBOT is on: the real robot will NOT move (set SIMULATE_ROBOT=0 in .env)")
        rt.robot_link = "simulator"
        return
    status = await rt.robot.status()
    device = status.get("device") if isinstance(status.get("device"), dict) else {}
    if not status.get("reachable"):
        rt.robot_link = "esp32_unreachable"
        log.warning("ESP32 NOT reachable at %s (%s). Is it powered and on the same hotspot? "
                    "If .local names don't resolve, add its IP to ESP32_URLS in .env.",
                    ", ".join(rt.cfg.esp32.base_urls), status.get("error", "no answer"))
    elif device.get("arduino_last_seen_ms", -1) == -1 and await rt.robot.distance() is None:
        rt.robot_link = "arduino_silent"
        log.warning("ESP32 OK at %s, but it has not heard from the Arduino yet: check the UART wires "
                    "(GPIO17->A2, A3->divider->GPIO16), common GND and that the Arduino is powered.",
                    status.get("url"))
    else:
        rt.robot_link = "ok"
        log.info("Robot link OK: ESP32 at %s (%s), Arduino answering", status.get("url"), device.get("ip"))


async def _monitor_robot(rt: Runtime) -> None:
    """Startup link check, then poll the robot's status every ROBOT_POLL_S.

    The ESP32 cannot push to the laptop (it does not know its address and a push would block its
    loop), so the laptop asks: GET /status -> "rolled_over" comes from the Arduino's tilt switch.
    Changes are pushed to every phone as "rollover" / "upright" events.
    """
    await _check_robot_link(rt)
    was_reachable = rt.robot_link != "esp32_unreachable"
    while True:
        await asyncio.sleep(ROBOT_POLL_S)
        try:
            status = await rt.robot.status()
        except Exception as exc:  # noqa: BLE001 - never let the monitor die
            log.warning("Robot status poll failed: %s", exc)
            continue
        reachable = bool(status.get("reachable"))
        if reachable != was_reachable and not rt.cfg.simulate_robot:
            rt.robot_link = "ok" if reachable else "esp32_unreachable"
            log.log(logging.INFO if reachable else logging.WARNING,
                    "Robot link %s", "restored" if reachable else "LOST (ESP32 not answering)")
        was_reachable = reachable
        device = status.get("device")
        if reachable and isinstance(device, dict) and isinstance(device.get("rolled_over"), bool):
            if device["rolled_over"] != rt.controller.rolled_over:
                log.warning("Robot %s", "TIPPED OVER" if device["rolled_over"] else "back on its wheels")
            rt.controller.set_rolled_over(device["rolled_over"])


@asynccontextmanager
async def lifespan(app: FastAPI):
    rt = Runtime(build_config())
    app.state.rt = rt
    pruner = asyncio.create_task(_prune_sessions_forever(rt))
    log.info("Robot transport: %s | LLM: %s | map %gx%g cm",
             rt.robot.name, rt.cfg.llm.model if rt.brain.primary else "offline", MAP_WIDTH_CM, MAP_HEIGHT_CM)
    checker = asyncio.create_task(_monitor_robot(rt))
    try:
        yield
    finally:
        pruner.cancel()
        checker.cancel()
        await rt.aclose()  # also sends STOP to the robot if it is moving


app = FastAPI(title="ThreeCore Smart Tour Guide", version="0.2.0", lifespan=lifespan)
app.state.https_active = False
if STATIC_DIR.is_dir():
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


def rt_of(request: Request) -> Runtime:
    return request.app.state.rt


def busy_response(rt: Runtime) -> JSONResponse:
    rolled = rt.controller.rolled_over
    return JSONResponse(
        status_code=409,
        content={"code": "ROBOT_ROLLED_OVER" if rolled else "ROBOT_BUSY",
                 "message": both("rollover" if rolled else "busy"), "robot_state": rt.controller.snapshot()},
    )


# =============================================================================
# Request models
# =============================================================================
class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=1000)
    session_id: str | None = Field(default=None, max_length=64)
    profile: Profile = Profile.STANDARD
    language: Language = Language.RO

    @field_validator("message")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("message is empty")
        return v


class NavigateRequest(BaseModel):
    exhibit_id: str


class ManualMoveRequest(BaseModel):
    action: Action
    amount: float | None = Field(default=None, gt=0, le=500, description="cm (FWD/BACK/LEFT/RIGHT) or degrees (ROT_*)")
    duration_ms: int | None = Field(default=None, ge=100, le=60_000, description="raw duration, for calibration")
    speed: int | None = Field(default=None, ge=0, le=255)


class RolloverRequest(BaseModel):
    rolled_over: bool = True


class PoseRequest(BaseModel):
    x_cm: float | None = None
    y_cm: float | None = None
    heading_deg: float = 0.0


# =============================================================================
# Routes
# =============================================================================
@app.get("/", include_in_schema=False)
async def index() -> Any:
    page = STATIC_DIR / "index.html"
    if page.is_file():
        return FileResponse(page)
    return {"app": "ThreeCore Smart Tour Guide", "docs": "/docs", "note": "frontend not built yet"}


@app.get("/qr", include_in_schema=False)
async def qr_page() -> Any:
    """Full-screen QR code to show the jury on the laptop screen."""
    page = STATIC_DIR / "qr.html"
    if page.is_file():
        return FileResponse(page)
    raise HTTPException(404, "static/qr.html missing")


@app.get("/api/urls")
async def urls() -> dict[str, Any]:
    """Addresses at which phones on the hotspot can reach this laptop."""
    ips = lan_addresses()
    http = [f"http://{ip}:{PORT}" for ip in ips]
    https = [f"https://{ip}:{HTTPS_PORT}" for ip in ips] if app.state.https_active else []
    return {"http": http, "https": https, "preferred": (https or http or [None])[0],
            "https_active": app.state.https_active}


@app.get("/api/qr.svg", include_in_schema=False)
async def qr_svg(url: str) -> Response:
    """QR code (SVG) for one of this laptop's own URLs."""
    known = await urls()
    allowed = set(known["http"]) | set(known["https"])
    if url not in allowed:
        raise HTTPException(400, "Only this server's own LAN addresses can be encoded")
    try:
        import segno
    except ImportError:
        raise HTTPException(501, "Package 'segno' missing (pip install segno)") from None
    buffer = io.BytesIO()
    segno.make(url, error="m").save(buffer, kind="svg", scale=10, border=2, xmldecl=False,
                                    dark="#111111", light="#ffffff")
    return Response(buffer.getvalue(), media_type="image/svg+xml", headers={"Cache-Control": "no-store"})


@app.get("/api/health")
async def health(request: Request) -> dict[str, Any]:
    rt = rt_of(request)
    return {
        "ok": True,
        "simulate_robot": rt.cfg.simulate_robot,
        "robot_link": rt.robot_link,     # ok | esp32_unreachable | arduino_silent | simulator | checking
        "llm": rt.cfg.llm.model if rt.brain.primary else "offline",
        "llm_last_source": rt.brain.last_source,
        "llm_last_error": rt.brain.last_error,
        "sessions": len(rt.sessions),
        "event_subscribers": rt.bus.subscriber_count,
    }


@app.get("/api/config")
async def ui_config(request: Request) -> dict[str, Any]:
    """Everything the frontend needs to draw the map and the mode switches."""
    rt = rt_of(request)
    return {
        "museum": rt.kb.muzeu.nume,
        "map": {"width_cm": rt.cfg.map.width_cm, "height_cm": rt.cfg.map.height_cm},
        "start_pose": rt.controller.start_pose.as_dict(),
        "exhibits": [e.summary() for e in rt.kb.exponate],
        "profiles": [p.value for p in Profile],
        "languages": [lang.value for lang in Language],
        "simulate_robot": rt.cfg.simulate_robot,
    }


@app.get("/api/exhibits")
async def list_exhibits(request: Request) -> list[dict[str, Any]]:
    return [e.summary() for e in rt_of(request).kb.exponate]


@app.get("/api/exhibits/{exhibit_id}")
async def get_exhibit(exhibit_id: str, request: Request) -> dict[str, Any]:
    exhibit = rt_of(request).kb.get(exhibit_id)
    if exhibit is None:
        raise HTTPException(404, f"Unknown exhibit {exhibit_id!r}")
    return exhibit.model_dump()


@app.post("/api/chat")
async def chat(body: ChatRequest, request: Request) -> dict[str, Any]:
    """Main conversational endpoint (text from the chat box or from speech recognition)."""
    return await rt_of(request).service.chat(body.session_id, body.message, body.profile, body.language)


@app.delete("/api/chat/{session_id}")
async def reset_chat(session_id: str, request: Request) -> dict[str, Any]:
    return {"reset": rt_of(request).sessions.reset(session_id)}


@app.get("/api/robot/state")
async def robot_state(request: Request) -> dict[str, Any]:
    return rt_of(request).controller.snapshot()


@app.get("/api/robot/events")
async def robot_events(request: Request) -> StreamingResponse:
    """Server-Sent Events: every phone receives live pose/plan/obstacle/arrival events.

    Frontend: new EventSource('/api/robot/events').onmessage = e => JSON.parse(e.data)
    """
    rt = rt_of(request)
    queue = rt.bus.subscribe()

    async def stream():
        try:
            hello = {"type": "hello", "state": rt.controller.snapshot()}
            yield f"retry: 2000\ndata: {json.dumps(hello)}\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15)
                except asyncio.TimeoutError:
                    yield ": keep-alive\n\n"
                    continue
                yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
        finally:
            rt.bus.unsubscribe(queue)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/api/robot/navigate", status_code=202)
async def navigate(body: NavigateRequest, request: Request) -> Any:
    """Direct navigation (e.g. tapping an exhibit on the map), no LLM involved."""
    rt = rt_of(request)
    exhibit = rt.kb.get(body.exhibit_id)
    if exhibit is None:
        raise HTTPException(404, f"Unknown exhibit {body.exhibit_id!r}")
    try:
        info = rt.controller.start_navigation(exhibit)
    except RobotBusyError:
        return busy_response(rt)
    return {"accepted": info is not None, "already_there": info is None,
            "plan": info.as_dict() if info else None, "robot_state": rt.controller.snapshot()}


@app.post("/api/robot/manual", status_code=202)
async def manual_move(body: ManualMoveRequest, request: Request) -> Any:
    """Direct movement / calibration helper: give `amount` (cm or deg) OR `duration_ms`."""
    rt = rt_of(request)
    if body.action not in MOTION_ACTIONS:
        raise HTTPException(422, "Use POST /api/robot/stop to stop")
    if (body.amount is None) == (body.duration_ms is None):
        raise HTTPException(422, "Provide exactly one of `amount` or `duration_ms`")
    try:
        info = rt.controller.start_manual(body.action, amount=body.amount, duration_ms=body.duration_ms,
                                          speed=body.speed)
    except RobotBusyError:
        return busy_response(rt)
    return {"accepted": info is not None, "plan": info.as_dict() if info else None,
            "robot_state": rt.controller.snapshot()}


@app.post("/api/robot/stop")
async def stop(request: Request) -> dict[str, Any]:
    """Always accepted, even while another user's plan is running."""
    rt = rt_of(request)
    ok = await rt.controller.stop()
    return {"stopped": ok, "robot_state": rt.controller.snapshot()}


@app.post("/api/robot/reset_pose")
async def reset_pose(body: PoseRequest, request: Request) -> Any:
    """Re-sync the map after the robot was put back by hand (default: start point)."""
    rt = rt_of(request)
    start = rt.controller.start_pose
    pose = Pose(start.x if body.x_cm is None else body.x_cm,
                start.y if body.y_cm is None else body.y_cm,
                body.heading_deg)
    try:
        rt.controller.reset_pose(pose)
    except RobotBusyError:
        return busy_response(rt)
    return rt.controller.snapshot()


@app.get("/api/robot/device_status")
async def device_status(request: Request) -> dict[str, Any]:
    """Proxy of ESP32 GET /status (or simulator info)."""
    return await rt_of(request).robot.status()


@app.post("/api/sim/rollover")
async def sim_rollover(body: RolloverRequest, request: Request) -> dict[str, Any]:
    """Simulation only: tip the virtual robot over / put it back (the monitor reports it)."""
    rt = rt_of(request)
    if not isinstance(rt.robot, SimulatedRobotClient):
        raise HTTPException(400, "Only available with SIMULATE_ROBOT = True")
    rt.robot.set_rolled_over(body.rolled_over)
    return {"rolled_over": body.rolled_over}


@app.post("/api/sim/obstacle")
async def sim_obstacle(request: Request) -> dict[str, Any]:
    """Simulation only: the current/next FWD segment hits a virtual obstacle."""
    rt = rt_of(request)
    if not isinstance(rt.robot, SimulatedRobotClient):
        raise HTTPException(400, "Only available with SIMULATE_ROBOT = True")
    rt.robot.trigger_obstacle()
    return {"armed": True}


# =============================================================================
# Entry point
# =============================================================================
def lan_addresses() -> list[str]:
    """This laptop's LAN IPv4 addresses, the one used for outgoing traffic first."""
    primary: str | None = None
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))   # no packet is sent; picks the outgoing interface
            primary = s.getsockname()[0]
    except OSError:
        pass
    others: set[str] = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            others.add(info[4][0])
    except OSError:
        pass
    ordered = ([primary] if primary else []) + sorted(others - {primary})
    return [ip for ip in ordered if ip and not ip.startswith("127.")]


def _https_files() -> tuple[str, str] | None:
    if not HTTPS_ENABLED:
        return None
    if SSL_CERTFILE and SSL_KEYFILE:
        return SSL_CERTFILE, SSL_KEYFILE
    paths = ensure_certificate(CERT_DIR, lan_addresses(), [socket.gethostname()])
    return (str(paths[0]), str(paths[1])) if paths else None


async def _serve(http_cfg, https_cfg) -> None:
    """Run the HTTP server (owns the app lifespan) and, once it is up, the HTTPS one."""
    import uvicorn

    servers = [uvicorn.Server(http_cfg)]
    tasks = [asyncio.create_task(servers[0].serve())]
    if https_cfg is not None:
        while not servers[0].started and not tasks[0].done():
            await asyncio.sleep(0.05)   # HTTPS must not answer before startup finished
        if servers[0].started:
            servers.append(uvicorn.Server(https_cfg))
            tasks.append(asyncio.create_task(servers[1].serve()))
    # When one server stops (Ctrl+C or error) stop the other one too.
    _, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    for server in servers:
        server.should_exit = True
    await asyncio.gather(*pending, return_exceptions=True)


def main() -> None:
    import uvicorn

    https_files = _https_files()
    app.state.https_active = https_files is not None
    ips = lan_addresses() or ["<LAPTOP_IP>"]
    for ip in ips:
        if https_files:
            log.info("Visitors / jury (voice): https://%s:%d", ip, HTTPS_PORT)
        log.info("Visitors / jury (text):  http://%s:%d", ip, PORT)
    log.info("QR code for the jury: http://localhost:%d/qr", PORT)

    http_cfg = uvicorn.Config(app, host=HOST, port=PORT, log_level="info")
    https_cfg = (
        uvicorn.Config(app, host=HOST, port=HTTPS_PORT, log_level="info", lifespan="off",
                       ssl_certfile=https_files[0], ssl_keyfile=https_files[1])
        if https_files else None
    )
    try:
        asyncio.run(_serve(http_cfg, https_cfg))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
