# ThreeCore — wiring & flashing

## Pin map

| From | To | Notes |
|---|---|---|
| ESP32 **GPIO17** (TX2) | Arduino **A2** (SoftwareSerial RX) | direct wire, 3.3 V is read as HIGH by the Uno |
| Arduino **A3** (SoftwareSerial TX) | **1 kΩ** → node → **2 kΩ** → GND; node → ESP32 **GPIO16** (RX2) | divider: 5 V → 3.3 V, protects the ESP32 |
| HC-SR04 **TRIG** | Arduino **A0** | |
| HC-SR04 **ECHO** | Arduino **A1** | |
| HC-SR04 **VCC / GND** | shield **5V / GND** | |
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
                               A0 ──► HC-SR04 TRIG
                               A1 ◄── HC-SR04 ECHO
```

## Flash the Arduino Uno (`arduino_uno/arduino_uno.ino`)

1. Arduino IDE → board **Arduino Uno**. No extra libraries (Wire and SoftwareSerial are built in).
2. Upload, open **Serial Monitor at 115200 baud, line ending "Newline"**.
   You should see `PCA9685 at 0x60` (or another address — it is auto-detected).
3. **Wheel check — robot on a box, wheels in the air:** type `TEST`. Each wheel spins in turn
   (M1 FL, M2 RL, M3 RR, M4 FR) and must roll **forward**. For every wheel that spins backwards,
   set its `Mx_INVERT` to `1` at the top of the sketch and upload again.
4. Try `FWD,160,1000`, `RIGHT,160,1000`, `ROT_L,160,1000` (robot on the floor). If LEFT/RIGHT
   strafe the wrong way while FWD is correct, the Mecanum wheels are mounted mirrored: swap the
   front-left with the front-right wheel and the rear-left with the rear-right wheel (just the
   wheels, not the motors).
5. `DIST` prints the ultrasonic distance; put your hand at 10 cm and check it.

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

## Protocol summary

* Laptop → ESP32: `POST /move {"action","speed","duration_ms"}` → waits for the move,
  replies `{"status":"OK|OBSTACLE|ERR","executed","obstacle_detected","elapsed_ms"}`.
  `POST /stop` is answered at once and interrupts a running move. HTTP 409 = busy,
  400 = invalid, 502 = Arduino reset during the move, 504 = Arduino did not answer.
* ESP32 → Arduino: `CMD:FWD,160,1500\n`; Arduino → ESP32: `ACK:OK,1500\n`,
  `ACK:OBSTACLE,820\n`, `ACK:ERR\n`, and `BOOT\n` after a reset.
  STOP during a move produces exactly one `ACK:OK,<elapsed>` that closes the move.
* Safety: every move ends by itself after `duration_ms`; FWD will not start, and stops within
  ~0.1 s, when something is closer than 20 cm; the ESP32 stops the robot if the laptop
  disconnects in the middle of a move or the Arduino does not answer.
