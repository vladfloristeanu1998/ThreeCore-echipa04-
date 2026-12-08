# tour_guide_app — backend (Tier 3)

FastAPI backend: conversational brain (Gemini + offline fallback), dead-reckoning
navigation, multi-user `is_moving` lock, live robot events for the 2D map.

## Run (Windows)

**Double-click `start.bat`.** The first run creates `.venv` (with the `py` launcher, so the
ESP-IDF Python is never used by mistake), installs the packages, creates `.env` from
`.env.example` and asks for the Gemini API key; later runs just start the app.
Linux/macOS: `./start.sh`. Manual equivalent:

```powershell
cd tour_guide_app
py -3 -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
copy .env.example .env        # then put your GEMINI_API_KEY in .env (never in .env.example)
.venv\Scripts\python.exe app.py
```

* **Jury QR code:** open `http://localhost:5000/qr` on the laptop screen.
* Phones: `https://<LAPTOP_IP>:5443` (voice works; tap **Advanced → Proceed** on the
  certificate warning once) or `http://<LAPTOP_IP>:5000` (text only — phones block the
  microphone on plain HTTP). The addresses are printed at startup.
* Allow Python through the Windows firewall on **Private** networks when asked, and make
  sure Windows marks the hotspot network as *Private*, otherwise phones cannot connect.
* API docs (try every endpoint from the browser): `http://localhost:5000/docs`
* Tests: `.venv\Scripts\python.exe -m pytest -q`
* Run a single process only (no `--workers`): the robot state lives in memory.

`SIMULATE_ROBOT=0` (default) drives the real robot through `ESP32_URLS`
(default `http://threecore.local`). At startup the app checks the link and logs it;
`/api/health` → `robot_link` is `ok`, `esp32_unreachable`, `arduino_silent` or `simulator`.
Set `SIMULATE_ROBOT=1` to work without hardware (virtual robot).

## Layout

| File | Purpose |
|---|---|
| `app.py` | **Configuration block** (SIMULATE_ROBOT, calibration, map, ESP32, Gemini) + HTTP routes |
| `guide/knowledge.py` | Loads/validates `data/patrimoniu.json` |
| `guide/navigation.py` | Pose math, route planning (re-align heading → Y → X), segment splitting |
| `guide/robot_client.py` | `Esp32RobotClient` (Contract 2) and `SimulatedRobotClient` |
| `guide/controller.py` | Pose + `is_moving` lock, runs plans in the background, STOP, gestures |
| `guide/llm.py` | Gemini REST call with JSON schema (Contract 1), validation, offline brain |
| `guide/service.py` | Chat → decision → robot action → reply |
| `guide/events.py`, `guide/sessions.py` | Live events bus (SSE), per-phone chat history |
| `guide/certs.py` | Self-signed HTTPS certificate for the laptop's LAN IPs (auto-refreshed) |
| `static/index.html`, `app.js`, `style.css` | Visitor UI: chat + voice, live 2D map, modes, STOP, manual pad |
| `static/qr.html` | Full-screen QR code for the jury |

## Frontend

* **Voice:** mic button uses the browser's speech recognition (Chrome on Android works best;
  Firefox has none). Answers are read aloud by each phone (speaker button toggles it).
* **Modes:** Standard, *Nevăzători / Low vision* (high contrast, large text, everything
  read aloud, exhibits as a big list), *Copii / Kids* (playful theme, simpler answers). RO/EN.
* **Map:** robot position and heading live from `/api/robot/events`, planned route, trail.
  Tap an exhibit (or its number below the map) for its verified description and *Go there*.
* Only the phone that started a movement speaks the "arrived / obstacle" message; the
  others get a silent notification, so the jury's phones don't all talk at once.
* **Roll-over:** the app polls the ESP32 every second; if the tilt switch reports the robot
  tipped over, every phone shows a red "Tipped over" badge and warning, and moves are refused
  until it is back on its wheels (see `docs/WIRING.md`).

## API

| Method | Path | Notes |
|---|---|---|
| POST | `/api/chat` | `{message, session_id?, profile: standard\|visually_impaired\|kids, language: ro\|en}` |
| GET | `/api/config` | Map size, exhibits with coordinates, profiles, languages |
| GET | `/api/robot/events` | **SSE** stream: `hello`, `plan_started`, `segment_started`, `progress`, `arrived`, `obstacle`, `rollover`, `upright`, `stop_requested`, `error`, `plan_finished`, `pose_reset` |
| GET | `/api/robot/state` | Current pose / busy flag |
| POST | `/api/robot/navigate` | `{exhibit_id}` — 202, or **409 `ROBOT_BUSY`** / **409 `ROBOT_ROLLED_OVER`** |
| POST | `/api/robot/manual` | `{action, amount}` (cm or °) or `{action, duration_ms}` (calibration) |
| POST | `/api/robot/stop` | Always accepted, interrupts any plan |
| POST | `/api/robot/reset_pose` | Re-sync the map after placing the robot back at the start |
| GET | `/api/robot/device_status` | ESP32 `GET /status` |
| GET | `/api/health` | app status, incl. `simulate_robot` and `robot_link` |
| POST | `/api/sim/obstacle` | Simulation only: next/current FWD hits an obstacle |
| POST | `/api/sim/rollover` | Simulation only: `{"rolled_over": true/false}` tips the virtual robot over / back |

`/api/chat` reply: `reply_text`, `robot_action`, `target_exhibit_id`, `gesture`,
`action_status` (`accepted`, `rejected_busy`, `already_there`, `stopped`, `gesture`, `none`, `invalid`),
`plan`, `source` (`gemini` or `offline`), `robot_state`.

## Calibration

1. Put the robot at the start, `POST /api/robot/manual {"action":"FWD","duration_ms":3000}`.
2. Measure the distance D cm → `MS_PER_CM_LINEAR = 3000 / D`. Repeat 3× and average.
3. Same with `RIGHT` → `MS_PER_CM_STRAFE`, and `ROT_R` (measure degrees) → `MS_PER_DEGREE_ROT`.
4. Write the values in `.env` (or the config block in `app.py`) and restart.

## Contract notes (additions to the team spec)

* **Contract 1** adds `manual_action` + `manual_amount` (needed for `MOVE_MANUAL`);
  `"NONE"` is used instead of `null`. `gesture`: `NONE | NOD | WIGGLE` (net-zero rotations).
* **Contract 2** reply includes `"elapsed_ms"`: full-speed-equivalent motor time (pauses
  excluded, gentle start compensated by the firmware), so `distance = elapsed / MS_PER_CM`
  holds exactly and the map stays right after obstacles or STOP (see `docs/WIRING.md`).
  Without it the backend estimates it from the round-trip time and marks the pose approximate.
