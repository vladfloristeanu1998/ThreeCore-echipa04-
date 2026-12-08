# ThreeCore — Ghid Turistic Inteligent (25h@USV 2026)

Companion robotic omnidirecțional pentru explorarea interactivă a patrimoniului cultural, dezvoltat în cadrul concursului studențesc **25h@USV 2026** (*Patrimoniu cultural și tehnologii digitale avansate* — FIESC, Universitatea „Ștefan cel Mare” din Suceava).

## Arhitectura Sistemului (3 Niveluri)

1. **Nivelul 1 — Execuție & Locomoție (`arduino_uno/`)**
   * **Hardware:** Arduino Uno + QGPMaker Motor Shield + șasiu 4WD cu roți Mecanum + senzor ultrasonic HC-SR04 + buzzer.
   * **Rol:** Controlează deplasarea omnidirecțională (înainte/înapoi, lateral stânga/dreapta, rotire pe loc), mecanismul de siguranță (*watchdog*), evitarea coliziunilor și oprirea precisă în fața exponatelor, la primirea comenzilor prin UART.
2. **Nivelul 2 — Interconectivitate & Bridge (`esp32_bridge/`)**
   * **Hardware:** ESP32.
   * **Rol:** Expune un API HTTP în rețeaua Wi-Fi locală (`http://threecore.local`) și traduce cererile primite din aplicația AI în comenzi seriale scurte (`CMD:...`) către Arduino Uno.
3. **Nivelul 3 — Creier Conversațional & Interfață Turistică (`tour_guide_app/`)**
   * **Rol:** Interfață conversațională (text/voce) conectată la o bază de date culturală verificată (`data/patrimoniu.json`), capabilă să controleze deplasarea robotului între exponate și să adapteze explicațiile în funcție de profilul vizitatorului.

## Structura Repozitoriului

* `arduino_uno/` — Firmware Arduino (motoare Mecanum, senzor ultrasonic, buzzer, UART).
* `esp32_bridge/` — Firmware ESP32 (Wi-Fi, mDNS, server HTTP, puntea UART către Arduino).
* `tour_guide_app/` — Aplicația AI conversațională, harta interactivă și datele de patrimoniu.
* `docs/WIRING.md` — Conexiuni hardware, încărcarea firmware-ului, protocoale.

---

## Quick start (fresh clone → working robot)

You need: the robot (Arduino Uno + QGPMaker V5.x shield + ESP32 + HC-SR04 + buzzer), a phone
hotspot on **2.4 GHz**, a Windows laptop with the **Arduino IDE** and **Python 3.10+**
(python.org, tick "Add python.exe to PATH").

**1. Wiring** — exactly as in [`docs/WIRING.md`](docs/WIRING.md): ESP32 GPIO17 → Arduino A2,
Arduino A3 → 1 kΩ/2 kΩ divider → ESP32 GPIO16, **common GND**, HC-SR04 TRIG/ECHO on D2/D3,
buzzer on D8.

**2. Arduino** — open `arduino_uno/arduino_uno.ino`, board *Arduino Uno*, upload (no extra
libraries). Wheels in the air → Serial Monitor 115200 → type `TEST`: every wheel must roll
forward (else set its `Mx_INVERT`).

**3. ESP32** — Arduino IDE → Boards Manager → *esp32 by Espressif* → board *ESP32 Dev Module*.
Copy `esp32_bridge/secrets.example.h` to `esp32_bridge/secrets.h`, enter the hotspot name and
password, upload. Its Serial Monitor (115200) prints `Wi-Fi connected ... IP` and
`mDNS: http://threecore.local`.

**4. Power** — motor battery on the shield; **ESP32 from its own USB power bank** (motor current
spikes would reset it if it were powered from the shield). All grounds connected.

**5. Laptop** — connect the laptop to the same hotspot, then double-click
**`tour_guide_app/start.bat`**. The first run creates the Python environment, installs the
packages, creates `tour_guide_app/.env` and asks for the Gemini API key (Enter = offline mode).
The browser opens the QR page for the jury; phones scan it.

**6. Check** — `http://localhost:5000/api/health` must show `"robot_link": "ok"`. Then, with the
robot on the floor: `tour_guide_app\.venv\Scripts\python.exe tour_guide_app\tools\robot_selftest.py`
(drives every movement once, tests STOP and the obstacle sensor).

**7. Calibrate** the three `MS_PER_...` values in `.env` for your floor
(see [`tour_guide_app/README.md`](tour_guide_app/README.md#calibration)).

### Troubleshooting

| Symptom | Fix |
|---|---|
| `robot_link: esp32_unreachable` | ESP32 powered and on the **same** hotspot? If `threecore.local` doesn't open in the browser, put the IP from the ESP32 Serial Monitor in `.env`: `ESP32_URLS=http://threecore.local,http://<IP>` |
| `robot_link: arduino_silent` | UART wires (GPIO17→A2, A3→divider→GPIO16), **common GND**, Arduino powered |
| `robot_link: simulator` | `.env` has `SIMULATE_ROBOT=1` → set `0` and restart |
| ESP32 never connects to Wi-Fi | Hotspot must be **2.4 GHz** ("extend compatibility" on many phones); name/password in `secrets.h` |
| Phones can't open the site | Windows: hotspot network profile = **Private**, allow Python in the firewall |
| Microphone does not work on phones | Use the **https://…:5443** address (accept the certificate warning once) |
| Robot stutters when driving forward | False ultrasonic readings: see "Ultrasonic features" in `docs/WIRING.md` |

### Never commit secrets
`tour_guide_app/.env` (Gemini key), `esp32_bridge/secrets.h` (Wi-Fi password) and
`tour_guide_app/certs/` (private key) are git-ignored. Keep keys out of `.env.example` and the
source code.

## Echipa ThreeCore (Echipa 04)
* Facultatea de Inginerie Electrică și Știința Calculatoarelor — USV Suceava
