# ThreeCore — Ghid Turistic Inteligent (25h@USV 2026)

Companion robotic omnidirecțional pentru explorarea interactivă a patrimoniului cultural, dezvoltat în cadrul concursului studențesc **25h@USV 2026** (*Patrimoniu cultural și tehnologii digitale avansate* — FIESC, Universitatea „Ștefan cel Mare” din Suceava).

## Arhitectura Sistemului (3 Niveluri)

1. **Nivelul 1 — Execuție & Locomoție (`arduino_uno/`)**
   * **Hardware:** Arduino Uno + QGPMaker Motor Shield + șasiu 4WD cu roți Mecanum.
   * **Rol:** Controlează deplasarea omnidirecțională (înainte/înapoi, lateral stânga/dreapta, rotire pe loc) și mecanismul de siguranță (*watchdog*) la primirea comenzilor prin UART.
2. **Nivelul 2 — Interconectivitate & Bridge (`esp32_bridge/`)**
   * **Hardware:** ESP32.
   * **Rol:** Expune un API HTTP/WebSocket în rețeaua Wi-Fi locală și traduce cererile primite din aplicația AI în comenzi seriale scurte (`CMD:...`) către Arduino Uno.
3. **Nivelul 3 — Creier Conversațional & Interfață Turistică (`tour_guide_app/`)**
   * **Rol:** Interfață conversațională (text/voce) conectată la o bază de date culturală verificată (`data/patrimoniu.json`), capabilă să controleze deplasarea robotului între exponate și să adapteze explicațiile în funcție de profilul vizitatorului.

## Structura Repozitoriului

* `arduino_uno/` — Firmware Arduino pentru controlul motoarelor Mecanum și recepția serială.
* `esp32_bridge/` — Firmware ESP32 pentru serverul Wi-Fi și puntea UART către Arduino.
* `tour_guide_app/` — Aplicația AI conversațională, harta interactivă și datele de patrimoniu.
* `docs/` — Diagrame de conectare hardware și fotografii din timpul dezvoltării.

## Echipa ThreeCore (Echipa 04)
* Facultatea de Inginerie Electrică și Știința Calculatoarelor — USV Suceava