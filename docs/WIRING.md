# ThreeCore — wiring & flashing

## Pin map

| From | To | Notes |
|---|---|---|
| ESP32 **GPIO17** (TX2) | Arduino **A2** (SoftwareSerial RX) | direct wire, 3.3 V is read as HIGH by the Uno |
| Arduino **A3** (SoftwareSerial TX) | **1 kΩ** → node → **2 kΩ** → GND; node → ESP32 **GPIO16** (RX2) | divider: 5 V → 3.3 V, protects the ESP32 |
| HC-SR04 **TRIG** | Arduino **D2** | |
| HC-SR04 **ECHO** | Arduino **D3** | |
| HC-SR04 **VCC / GND** | shield **5V / GND** | |
| Buzzer (passive) **+** | Arduino **D8** | driven with `tone()`; **−** to GND |
| Tilt switch (4-pin rolling ball) | one leg → Arduino **D6**, one leg → **GND** | internal pull-up; if `TILT` never changes, the two legs are connected inside the switch → use the other pair |
| ESP32 **GND** | Arduino **GND** | **common ground is mandatory** |
| ESP32 USB | power bank | separate supply: motor current spikes would reset the ESP32 |
| Motor battery | shield DC jack / VIN | |

Already used by the shield (do not reuse): **A4/A5** (I2C to the PCA9685) and the motor
terminals M1–M4. Motors: **M1 front-left, M2 rear-left, M3 rear-right, M4 front-right**.
PCA9685 channels: M1 = PWM8/9, M2 = PWM10/11, M3 = PWM14/15, M4 = PWM12/13.

> If your ESP32 board is a **WROVER** module (has PSRAM), GPIO16/17 are not available:
> use e.g. GPIO25/26 and change `ARDUINO_RX_PIN` / `ARDUINO_TX_PIN` in `esp32_bridge.ino`.

```
 ESP32                 Arduino Uno + QGPMaker V5.3
 GPIO17 (TX2) ───────────────► A2 (RX)
 GPIO16 (RX2) ◄──┬──[1kΩ]────── A3 (TX)
                 └──[2kΩ]──┐
 GND ──────────────────────┴── GND
                               D2 ──► HC-SR04 TRIG
                               D3 ◄── HC-SR04 ECHO
                               D8 ──► buzzer
                               D6 ◄── tilt switch ── GND
```

## Flash the Arduino Uno (`arduino_uno/arduino_uno.ino`)

1. Arduino IDE → board **Arduino Uno**. No extra libraries (Wire and SoftwareSerial are built in).
2. Upload, open **Serial Monitor at 115200 baud** (any line-ending setting works).
   You should see `PCA9685 at 0x60` (or another address — it is auto-detected).
3. **Wheel check — robot on a box, wheels in the air:** type `TEST`. Each wheel spins in turn
   (M1 FL, M2 RL, M3 RR, M4 FR) and must roll **forward**. For every wheel that spins backwards,
   set its `Mx_INVERT` to `1` at the top of the sketch and upload again.
4. Try `FWD,160,1000`, `RIGHT,160,1000`, `ROT_L,160,1000` (robot on the floor). If LEFT/RIGHT
   strafe the wrong way while FWD is correct, the Mecanum wheels are mounted mirrored: swap the
   front-left with the front-right wheel and the rear-left with the rear-right wheel (just the
   wheels, not the motors).
5. `DIST` prints the ultrasonic distance; put your hand at 10 cm and check it. `BEEP` tests the buzzer.
6. `APPROACH,120,6000,15` in front of a box: the robot stops 15 cm from it.
7. `TILT` shows the tilt switch: `upright` while the robot stands normally; tip it over and
   type `TILT` again → `tilted`. The firmware learns which level means "upright" at power-up,
   so **switch the robot on while it stands on its wheels**.

## Flash the ESP32 (`esp32_bridge/esp32_bridge.ino`)

1. Arduino IDE → Boards Manager → install **esp32 by Espressif** → board **ESP32 Dev Module**.
2. Copy `secrets.example.h` to `secrets.h` (same folder) and enter the **2.4 GHz** hotspot
   name/password. `secrets.h` is git-ignored.
3. Upload, Serial Monitor at 115200: it prints the IP and `mDNS: http://threecore.local`.
4. Bench test without the laptop: type `CMD:FWD,160,1000` in the ESP32 Serial Monitor — the
   command is forwarded to the Arduino and the ACK is printed.
5. From the laptop: open `http://threecore.local/status` in a browser. If `.local` does not
   resolve on Windows, use the IP and put it in `tour_guide_app/.env`:
   `ESP32_URLS=http://threecore.local,http://<ESP32_IP>`.

## Run with the real robot

In `tour_guide_app/.env`: `SIMULATE_ROBOT=0`, restart `python app.py`, then calibrate
(`tour_guide_app/README.md` → Calibration).

## Ultrasonic features (Arduino + ESP32)

**Collision avoidance (FWD moves only — the sensor looks forward).** One ping every 60 ms;
readings below 3 cm are ignored. The robot only reacts when **4 readings in a row** are all
closer than 25 cm *and* each differs from the previous one by at most 4 cm: a real object gives
steady readings, while motor noise or floor reflections jump around (in simulation, even 50% false
readings while driving cause no stall). When that happens:

* **Wall / exhibit stand** — something the robot approached gradually and that does not move
  (also: something already standing still in front when a FWD move starts): the robot stops
  quietly right away (typically 14–15 cm from it). `/move` answers
  `"status":"OBSTACLE","detail":"wall"`. No waiting, no beeping — a wall never moves away.
* **Person / object that appears suddenly:** the robot stops and waits. After 5 s it beeps
  (200 ms on / 300 ms off). Once the way is clear (~0.25 s of clear readings) it stops beeping and
  drives the *remaining* time of the move (the way is clear beyond 30 cm). Still blocked after 30 s → cancelled,
  `"status":"OBSTACLE","detail":"blocked"`. If the person walks away but a wall is left closer
  than 30 cm, it stops quietly (`"detail":"wall"`).

Known limit: a person standing perfectly still in the robot's path, that the robot approaches
from far away, looks like a wall → the robot stops quietly instead of beeping.
`elapsed_ms` is full-speed-equivalent motor time: pauses are excluded and the slower gentle start
is compensated (the robot drives a few ms longer instead), so a 40 cm move really covers 40 cm
and the laptop's map stays right (verified end-to-end in simulation: within 0.3 cm).
STOP works while waiting. All values are `#define`s at the top of `arduino_uno.ino`
(`OBSTACLE_CM`, `OBSTACLE_CLEAR_CM`, `WAIT_BEFORE_BUZZ_MS`, `BLOCKED_GIVE_UP_MS`, `STATIC_*`).
Debug: type `SONAR` in the Arduino Serial Monitor to print every reading. Without the Serial
Monitor: `http://threecore.local/status` counts `pauses` (with `last_pause_cm`) and `walls`. If
`pauses` goes up during a FWD with nothing in front, the sensor still gets false readings while
the motors run → reduce electrical noise: keep the sensor wires short and away from the motor
wires (twist ECHO with GND), and solder a 100 nF + 47–100 µF capacitor across the HC-SR04's VCC/GND.

While the robot waits, the ESP32 sends the HTTP headers of the `/move` reply early and then one
space per second, so the laptop's HTTP timeout never fires; the JSON arrives at the end
(JSON parsers ignore the leading spaces). The current `tour_guide_app` works with this unchanged.

**New ESP32 endpoints (for the laptop app):**

`POST /approach` — precise stop in front of an exhibit stand. The robot must already face the
stand; it drives forward (or backward if too close) until the stand is exactly `target_cm` away.
```json
request  {"target_cm": 15, "speed": 120, "max_ms": 8000}        (all optional, these are the defaults)
response {"status": "OK", "executed": "APPROACH", "obstacle_detected": false,
          "elapsed_ms": 2150, "distance_cm": 15, "target_cm": 15}
```
`status`: `OK` (reached, `distance_cm` = final reading), `TIMEOUT` (`max_ms` used up first;
`distance_cm` −1 = nothing seen), `ERR`. HTTP 409 = busy, 400 = invalid values.

`GET /distance` → `{"status": "OK", "distance_cm": 42}` (−1 = nothing within ~2 m).

`GET /status` now also has `rolled_over`, `rollovers`, `blocked`, `buzzer`, `pauses`, `last_pause_cm`, `walls`,
`last_distance_cm`, `last_distance_age_ms`.

**Using it for position correction (laptop side, to do in `tour_guide_app`):** after
`/approach` succeeds in front of an exhibit whose stand surface is at known map coordinates,
the robot's front sensor is exactly `distance_cm` from that surface along its heading, so the
robot position can be *set* (not estimated) — e.g. facing +Y: `y_sensor = y_stand − distance_cm`
(subtract the sensor-to-robot-centre offset). Note for the map: while the robot waits for an
obstacle, the laptop's interpolated marker keeps moving until the reply arrives, then snaps to
the correct position; `GET /status` → `blocked` can be used to freeze it and show a message.

## Roll-over detection (tilt switch)

The Arduino samples the tilt switch every 10 ms. Short contacts from rattling while driving are
ignored; tilted for ~0.6 s = **tipped over**:
* the motors stop at once (a running move ends with `ACK:ROLLOVER,<elapsed>`) and every movement
  command is refused (`ACK:ROLLOVER,0`) — STOP still works;
* the buzzer sounds a **two-tone siren** (2500/1500 Hz, every 150 ms — different from the obstacle
  beeps) until the robot is back on its wheels; **STOP silences it** (from the website, the laptop
  or the Serial Monitor). Settings: `ROLLOVER_ALARM`, `ROLLOVER_HZ_*`, `STOP_MUTES_ALARM`;
* the ESP32 is told (`EVT:ROLLOVER,1`, repeated every 2 s while tipped over) and shows
  `"rolled_over": true` in `GET /status`; `/move` / `/approach` answer `"status":"ROLLOVER"`;
* the laptop app reads `/status` every second (`ROBOT_POLL_S`) and pushes a `rollover` event to
  every phone: red "Răsturnat / Tipped over" badge + warning; moves are refused with HTTP 409
  `ROBOT_ROLLED_OVER`, and the guide tells visitors to put the robot back on its wheels.

Upright again for 1.5 s without interruption → `EVT:ROLLOVER,0` → phones show "back on its
wheels", moves allowed again. (The ESP32 cannot push to the laptop: it does not know its address
and a blocking push would delay STOP — so the laptop polls; the delay is ≤ 1 s.)

## Protocol summary

* Laptop → ESP32: `POST /move {"action","speed","duration_ms"}` → waits for the move,
  replies `{"status":"OK|OBSTACLE|ERR","executed","obstacle_detected","elapsed_ms"}`.
  `POST /stop` is answered at once and interrupts a running move. HTTP 409 = busy,
  400 = invalid, 502 = Arduino reset during the move, 504 = Arduino did not answer.
* ESP32 → Arduino: `CMD:FWD,160,1500\n`, `CMD:APPROACH,120,8000,15\n`, `CMD:DIST,0,0\n`;
  Arduino → ESP32: `ACK:OK,1500\n`, `ACK:OBSTACLE,1050\n` (gave up after 30 s),
  `ACK:OK,2150,15\n` / `ACK:TIMEOUT,1500,-1\n` (APPROACH), `ACK:ERR\n`, `DIST:42\n`,
  `EVT:PAUSED,12\n` / `EVT:BUZZER\n` / `EVT:RESUMED\n` (waiting for an obstacle),
  `EVT:WALL,16\n` (right before `ACK:OBSTACLE` when it stopped at a wall/stand),
  `EVT:ROLLOVER,1\n` / `EVT:ROLLOVER,0\n` and `ACK:ROLLOVER,<elapsed>\n` (tilt switch),
  and `BOOT\n` after a reset.
  STOP during a move produces exactly one `ACK:OK,<elapsed>` that closes the move.
* Safety: every move ends by itself after `duration_ms` of motor time; FWD pauses within
  ~0.1 s when something is closer than 20 cm (see above); the ESP32 stops the robot if the
  laptop disconnects in the middle of a move or the Arduino does not answer.
* Flash **both** boards: an old ESP32 firmware would give up after ~2 s of obstacle waiting.
