"""ThreeCore hardware self-test: drives the real robot through every movement.

Talks straight to the ESP32 (no web UI, no Gemini), so it shows whether the
ESP32 -> Arduino -> motors chain works on bare metal.

Usage (from the tour_guide_app folder, robot ON THE FLOOR with ~60 cm free around it):
    .venv\\Scripts\\python.exe tools\\robot_selftest.py
Options:
    --url http://192.168.x.x   ESP32 address (default: first entry of ESP32_URLS in .env)
    --speed 160                PWM 0-255
    --ms 700                   duration of each test move
    --yes                      do not ask for confirmation before moving
    --skip-obstacle            skip the interactive ultrasonic test

You can run it while app.py is running; if the app is moving the robot at that moment
the ESP32 answers "busy" and the step is reported as failed.
"""

from __future__ import annotations

import argparse
import os
import sys
import threading
import time
from pathlib import Path

import httpx

APP_DIR = Path(__file__).resolve().parents[1]

MOVES = [
    ("FWD", "drives FORWARD"),
    ("BACK", "drives BACKWARD"),
    ("RIGHT", "slides sideways to the RIGHT (no turning)"),
    ("LEFT", "slides sideways to the LEFT (no turning)"),
    ("ROT_L", "turns LEFT on the spot (counter-clockwise)"),
    ("ROT_R", "turns RIGHT on the spot (clockwise)"),
]


def default_url() -> str:
    try:
        from dotenv import dotenv_values

        urls = dotenv_values(APP_DIR / ".env").get("ESP32_URLS") or ""
    except Exception:  # noqa: BLE001 - dotenv missing or unreadable .env
        urls = os.getenv("ESP32_URLS", "")
    first = [u.strip() for u in urls.split(",") if u.strip()]
    return first[0] if first else "http://threecore.local"


class Esp32:
    def __init__(self, url: str) -> None:
        self.url = url.rstrip("/")
        self.http = httpx.Client(timeout=httpx.Timeout(connect=4.0, read=15.0, write=5.0, pool=5.0))

    def status(self) -> dict:
        return self.http.get(self.url + "/status").json()

    def move(self, action: str, speed: int, ms: int) -> tuple[int, dict, float]:
        t0 = time.monotonic()
        resp = self.http.post(self.url + "/move", json={"action": action, "speed": speed, "duration_ms": ms})
        rtt = (time.monotonic() - t0) * 1000
        try:
            body = resp.json()
        except ValueError:
            body = {"status": "ERR", "detail": resp.text[:100]}
        return resp.status_code, body, rtt

    def stop(self) -> int:
        return self.http.post(self.url + "/stop", json={}).status_code


def ask(prompt: str, auto_yes: bool) -> bool:
    if auto_yes:
        return True
    try:
        return input(prompt + " [y/N] ").strip().lower() in {"y", "yes", "d", "da"}
    except EOFError:
        return False


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default=default_url())
    parser.add_argument("--speed", type=int, default=160)
    parser.add_argument("--ms", type=int, default=700)
    parser.add_argument("--yes", action="store_true")
    parser.add_argument("--skip-obstacle", action="store_true")
    args = parser.parse_args()

    if not 0 <= args.speed <= 255 or not 100 <= args.ms <= 3000:
        print("speed must be 0-255 and ms 100-3000")
        return 2

    esp = Esp32(args.url)
    results: list[tuple[str, bool, str]] = []

    # ---------------------------------------------------------------- 1. reach ESP32
    print(f"\n[1] ESP32 at {esp.url}")
    try:
        st = esp.status()
    except httpx.HTTPError as exc:
        print(f"    FAIL cannot reach the ESP32: {exc!r}")
        print("    -> same hotspot? try --url http://<ESP32_IP> (the IP is printed in the ESP32 Serial Monitor)")
        return 1
    seen = st.get("arduino_last_seen_ms", -1)
    print(f"    ip={st.get('ip')} rssi={st.get('rssi')} dBm busy={st.get('busy')} "
          f"arduino_last_seen_ms={seen} resets={st.get('arduino_resets')}")
    results.append(("ESP32 reachable", True, st.get("ip", "")))
    if seen == -1:
        print("    WARNING: the ESP32 has never heard from the Arduino (no BOOT/ACK yet).")
        print("             Check TX/RX wires (GPIO17->A2, A3->divider->GPIO16) and common GND.")
    if st.get("rssi", 0) < -75:
        print("    WARNING: weak Wi-Fi signal, keep the phone hotspot closer to the robot.")

    if not ask(f"\nThe robot will move ({args.ms} ms per step at speed {args.speed}). "
               "Is it on the floor with ~60 cm free around it?", args.yes):
        print("Aborted, nothing moved.")
        return 0

    # ---------------------------------------------------------------- 2. every movement
    print("\n[2] Movements — watch the robot after each line")
    for action, expected in MOVES:
        try:
            code, body, rtt = esp.move(action, args.speed, args.ms)
        except httpx.HTTPError as exc:
            print(f"    {action:<6} FAIL {exc!r}")
            results.append((action, False, repr(exc)))
            continue
        ok = code == 200 and body.get("status") == "OK"
        detail = (f"HTTP {code} status={body.get('status')} elapsed={body.get('elapsed_ms')} ms "
                  f"round-trip={rtt:.0f} ms" + (f" detail={body.get('detail')}" if body.get("detail") else ""))
        print(f"    {action:<6} {'ok  ' if ok else 'FAIL'} {detail}")
        print(f"           -> the robot should have: {expected}")
        if body.get("status") == "OBSTACLE":
            print("           (the ultrasonic sensor sees something closer than 20 cm in front)")
        results.append((action, ok, detail))
        time.sleep(0.6)

    # ---------------------------------------------------------------- 3. STOP mid-move
    print("\n[3] STOP during a move (turns for 3 s, STOP after 1 s)")
    holder: dict = {}

    def long_move() -> None:
        try:
            holder["res"] = esp.move("ROT_L", args.speed, 3000)
        except httpx.HTTPError as exc:
            holder["err"] = exc

    th = threading.Thread(target=long_move)
    th.start()
    time.sleep(1.0)
    t0 = time.monotonic()
    try:
        stop_code = esp.stop()
    except httpx.HTTPError as exc:
        stop_code = repr(exc)
    stop_ms = (time.monotonic() - t0) * 1000
    th.join(timeout=8)
    if "res" in holder:
        code, body, _ = holder["res"]
        elapsed = body.get("elapsed_ms")
        ok = stop_code == 200 and body.get("status") == "OK" and isinstance(elapsed, int) and elapsed < 2000
        detail = f"/stop HTTP {stop_code} in {stop_ms:.0f} ms, move ended after {elapsed} ms (expected ~1000)"
    else:
        ok, detail = False, f"/stop {stop_code}, move error {holder.get('err')!r}"
    print(f"    {'ok  ' if ok else 'FAIL'} {detail}")
    results.append(("STOP mid-move", ok, detail))
    time.sleep(0.6)
    if ok:  # turn back roughly to the original heading
        esp.move("ROT_R", args.speed, int(holder["res"][1].get("elapsed_ms") or 0) or 100)

    # ---------------------------------------------------------------- 4. obstacle
    if not args.skip_obstacle:
        print("\n[4] Ultrasonic obstacle stop")
    if not args.skip_obstacle and ask("    Hold your hand ~10 cm in front of the ultrasonic sensor. Ready?", args.yes):
        try:
            code, body, _ = esp.move("FWD", args.speed, 1000)
            ok = body.get("status") == "OBSTACLE"
            detail = f"status={body.get('status')} elapsed={body.get('elapsed_ms')} ms (expected OBSTACLE, 0 ms)"
        except httpx.HTTPError as exc:
            ok, detail = False, repr(exc)
        print(f"    {'ok  ' if ok else 'FAIL'} {detail}")
        if not ok and body.get("status") == "OK":
            print("    -> the robot drove forward: check TRIG=A0 / ECHO=A1 / 5V / GND, and type DIST in the "
                  "Arduino Serial Monitor")
        results.append(("Obstacle stop", ok, detail))

    # ---------------------------------------------------------------- summary
    print("\nSummary")
    for name, ok, _ in results:
        print(f"    {'PASS' if ok else 'FAIL'}  {name}")
    print("\nIf a wheel turned the wrong way: Arduino Serial Monitor -> TEST, then set Mx_INVERT (docs/WIRING.md).")
    return 0 if all(ok for _, ok, _ in results) else 1


if __name__ == "__main__":
    sys.exit(main())
