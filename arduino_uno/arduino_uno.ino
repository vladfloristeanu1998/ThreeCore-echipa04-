/*
 * ThreeCore — Tier 1: Arduino Uno + QGPMaker MotorShield V5.3 (4x TB67H450 via PCA9685)
 * ---------------------------------------------------------------------------------
 *  - Omnidirectional Mecanum moves: FWD, BACK, LEFT, RIGHT, ROT_L, ROT_R, STOP
 *  - Watchdog: every move stops by itself after duration_ms (and on STOP)
 *  - HC-SR04 on the front: FWD stops if an obstacle is closer than OBSTACLE_CM
 *  - UART link to the ESP32 bridge (SoftwareSerial, 9600 bps, '\n'-terminated)
 *
 *  Contract 3 (ESP32 -> Arduino):   CMD:<ACTION>,<SPEED 0-255>,<DURATION_MS 100-10000>\n
 *                                   CMD:STOP,0,0\n
 *  Replies (Arduino -> ESP32):      ACK:OK,<elapsed_ms>\n        move finished / interrupted by STOP
 *                                   ACK:OBSTACLE,<elapsed_ms>\n  stopped early by the ultrasonic sensor
 *                                   ACK:ERR\n                    invalid command / busy / motor shield missing
 *                                   BOOT\n                       sent once after every reset
 *  ",<elapsed_ms>" extends the team contract so the laptop's map stays exact after an
 *  interruption. A parser that only looks at "ACK:OK" / "ACK:OBSTACLE" still works.
 *
 *  STOP while a move runs -> exactly ONE reply ("ACK:OK,<elapsed>") that closes that move.
 *  STOP while idle        -> "ACK:OK,0".
 *
 *  USB Serial Monitor (115200 baud, "Newline"): same commands with or without "CMD:",
 *  plus HELP, STATUS, DIST and TEST (spins each wheel forward in turn to check wiring).
 *
 *  No external libraries: the PCA9685 is driven directly over I2C (A4 = SDA, A5 = SCL).
 */

#include <Wire.h>
#include <SoftwareSerial.h>
#include <stdlib.h>
#include <string.h>

// =============================== CONFIGURATION ===================================
// --- UART to ESP32 (free analog pins; A0/A1 are used by the ultrasonic sensor) -----
#define ESP_RX_PIN        A2      // Arduino RX  <-  ESP32 GPIO17 (TX2), 3.3 V is enough
#define ESP_TX_PIN        A3      // Arduino TX  ->  1k/2k divider  ->  ESP32 GPIO16 (RX2)
#define ESP_BAUD          9600
#define USB_BAUD          115200

// --- HC-SR04 ultrasonic sensor (front) -------------------------------------------------
#define US_TRIG_PIN       A0
#define US_ECHO_PIN       A1
#define OBSTACLE_CM       20      // stop FWD when something is closer than this
#define OBSTACLE_CONFIRM  2       // consecutive close readings needed (filters glitches)
#define US_PERIOD_MS      60      // HC-SR04 needs >= 60 ms between pings
#define US_IDLE_PERIOD_MS 200     // slower polling while not moving forward
#define US_TIMEOUT_US     6000UL  // ~1 m: anything farther counts as "clear"

// --- Motor shield ------------------------------------------------------------------------
#define PCA9685_ADDR      0x00    // 0x00 = auto-detect (tries 0x60..0x63, 0x40..0x43)
#define PWM_FREQ_HZ       1600
#define BRAKE_MS          150     // active brake after every stop, then coast

// PCA9685 channels driving each TB67H450 (IN1, IN2) — from the V5.3 schematic
#define M1_IN1 8                  // M1 = front-left
#define M1_IN2 9
#define M2_IN1 10                 // M2 = rear-left
#define M2_IN2 11
#define M3_IN1 14                 // M3 = rear-right
#define M3_IN2 15
#define M4_IN1 12                 // M4 = front-right
#define M4_IN2 13

// Set to 1 for any wheel that spins backwards on "TEST" (depends on motor wiring)
#define M1_INVERT 0
#define M2_INVERT 1
#define M3_INVERT 1
#define M4_INVERT 0

// --- Command limits (Contract 2/3) ---------------------------------------------------------
#define MIN_DURATION_MS   100
#define MAX_DURATION_MS   10000
#define CMD_LINE_MAX          40
// ===========================================================================================

SoftwareSerial espSerial(ESP_RX_PIN, ESP_TX_PIN);

// Wheel order used by the mixing table: front-left, rear-left, rear-right, front-right
enum Wheel : uint8_t { FL = 0, RL = 1, RR = 2, FR = 3 };
const uint8_t WHEEL_IN1[4]    = {M1_IN1, M2_IN1, M3_IN1, M4_IN1};
const uint8_t WHEEL_IN2[4]    = {M1_IN2, M2_IN2, M3_IN2, M4_IN2};
const bool    WHEEL_INVERT[4] = {M1_INVERT, M2_INVERT, M3_INVERT, M4_INVERT};

enum Action : uint8_t { ACT_FWD, ACT_BACK, ACT_LEFT, ACT_RIGHT, ACT_ROT_L, ACT_ROT_R, ACT_STOP, ACT_INVALID };
const char *const ACTION_NAMES[] = {"FWD", "BACK", "LEFT", "RIGHT", "ROT_L", "ROT_R", "STOP"};

// Mecanum mixing (rollers in "X" seen from above). Sign per wheel: FL, RL, RR, FR
const int8_t MIX[6][4] = {
  /* FWD   */ {+1, +1, +1, +1},
  /* BACK  */ {-1, -1, -1, -1},
  /* LEFT  */ {+1, -1, +1, -1},
  /* RIGHT */ {-1, +1, -1, +1},   // -1, +1, -1, +1
  /* ROT_L */ {-1, -1, +1, +1},   // counter-clockwise
  /* ROT_R */ {+1, +1, -1, -1},   // clockwise
};

enum Source : uint8_t { SRC_ESP, SRC_USB };

struct Move {
  bool     active;
  uint8_t  action;
  uint8_t  speed;
  uint16_t duration;
  uint32_t startMs;
  Source   src;
} mv = {false, ACT_STOP, 0, 0, 0, SRC_ESP};

uint8_t  pcaAddr = 0;
uint32_t brakeUntil = 0;
bool     braking = false;
uint32_t lastPingMs = 0;
int      lastDistanceCm = -1;          // -1 = nothing within range
uint32_t lastDistanceMs = 0;
uint8_t  closeCount = 0;

char espLine[CMD_LINE_MAX + 1]; uint8_t espLen = 0; bool espOverflow = false;
char usbLine[CMD_LINE_MAX + 1]; uint8_t usbLen = 0; bool usbOverflow = false;

// ------------------------------------------------------------------------------ helpers
Stream &out(Source s) { return s == SRC_ESP ? (Stream &)espSerial : (Stream &)Serial; }

void sendAck(Source s, const char *status, int32_t elapsed) {
  Stream &o = out(s);
  o.print(F("ACK:"));
  o.print(status);
  if (elapsed >= 0) { o.print(','); o.print(elapsed); }
  o.print('\n');
  if (s == SRC_ESP) {                        // mirror to USB for debugging
    Serial.print(F("-> ESP ACK:")); Serial.print(status);
    if (elapsed >= 0) { Serial.print(','); Serial.print(elapsed); }
    Serial.println();
  }
}

uint8_t parseAction(const char *s) {
  for (uint8_t i = 0; i <= ACT_STOP; i++) {
    if (strcasecmp(s, ACTION_NAMES[i]) == 0) return i;
  }
  return ACT_INVALID;
}

// --------------------------------------------------------------------------- PCA9685
bool i2cProbe(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

void pcaWrite8(uint8_t reg, uint8_t val) {
  Wire.beginTransmission(pcaAddr);
  Wire.write(reg);
  Wire.write(val);
  Wire.endTransmission();
}

uint8_t pcaRead8(uint8_t reg) {
  Wire.beginTransmission(pcaAddr);
  Wire.write(reg);
  Wire.endTransmission();
  Wire.requestFrom(pcaAddr, (uint8_t)1);
  return Wire.available() ? Wire.read() : 0;
}

void pcaSetPWM(uint8_t ch, uint16_t on, uint16_t off) {
  Wire.beginTransmission(pcaAddr);
  Wire.write(0x06 + 4 * ch);                 // LEDn_ON_L
  Wire.write(on & 0xFF);
  Wire.write(on >> 8);
  Wire.write(off & 0xFF);
  Wire.write(off >> 8);
  Wire.endTransmission();
}

// duty 0..4096 (4096 = fully on)
void pcaSetDuty(uint8_t ch, uint16_t duty) {
  if (duty >= 4096)   pcaSetPWM(ch, 4096, 0);   // full ON bit
  else if (duty == 0) pcaSetPWM(ch, 0, 4096);   // full OFF bit
  else                pcaSetPWM(ch, 0, duty);
}

bool pcaInit() {
  pcaAddr = 0;
  if (PCA9685_ADDR != 0x00) {
    if (i2cProbe(PCA9685_ADDR)) pcaAddr = PCA9685_ADDR;
  } else {
    const uint8_t candidates[] = {0x60, 0x61, 0x62, 0x63, 0x40, 0x41, 0x42, 0x43};
    for (uint8_t i = 0; i < sizeof(candidates); i++) {
      if (i2cProbe(candidates[i])) { pcaAddr = candidates[i]; break; }
    }
  }
  if (!pcaAddr) return false;

  uint8_t prescale = (uint8_t)(25000000.0 / (4096.0 * PWM_FREQ_HZ) + 0.5) - 1;
  uint8_t oldmode = pcaRead8(0x00) & 0x7F;
  pcaWrite8(0x00, (oldmode & 0x7F) | 0x10);    // MODE1: sleep
  pcaWrite8(0xFE, prescale);                    // PRE_SCALE
  pcaWrite8(0x00, oldmode & ~0x10);             // wake
  delay(5);
  pcaWrite8(0x00, (oldmode & ~0x10) | 0xA0);    // restart + auto-increment
  pcaWrite8(0x01, 0x04);                        // MODE2: totem-pole outputs
  for (uint8_t w = 0; w < 4; w++) { pcaSetDuty(WHEEL_IN1[w], 0); pcaSetDuty(WHEEL_IN2[w], 0); }
  return true;
}

// ---------------------------------------------------------------------------- motors
// speed -255..255 (sign = direction as seen by the robot)
void setWheel(uint8_t w, int16_t speed) {
  if (WHEEL_INVERT[w]) speed = -speed;
  uint16_t mag = speed < 0 ? -speed : speed;
  uint16_t duty = mag >= 255 ? 4096 : mag * 16;
  if (speed > 0)      { pcaSetDuty(WHEEL_IN1[w], duty); pcaSetDuty(WHEEL_IN2[w], 0); }
  else if (speed < 0) { pcaSetDuty(WHEEL_IN1[w], 0);    pcaSetDuty(WHEEL_IN2[w], duty); }
  else                { pcaSetDuty(WHEEL_IN1[w], 0);    pcaSetDuty(WHEEL_IN2[w], 0); }   // coast
}

void driveAction(uint8_t action, uint8_t speed) {
  for (uint8_t w = 0; w < 4; w++) setWheel(w, (int16_t)MIX[action][w] * speed);
  braking = false;
}

void brakeAll() {
  if (!pcaAddr) return;
  for (uint8_t w = 0; w < 4; w++) { pcaSetDuty(WHEEL_IN1[w], 4096); pcaSetDuty(WHEEL_IN2[w], 4096); }  // IN1=IN2=H
  braking = true;
  brakeUntil = millis() + BRAKE_MS;
}

void coastAll() {
  if (!pcaAddr) return;
  for (uint8_t w = 0; w < 4; w++) setWheel(w, 0);
  braking = false;
}

// ----------------------------------------------------------------------------- sonar
int readDistanceCm() {
  digitalWrite(US_TRIG_PIN, LOW);
  delayMicroseconds(2);
  digitalWrite(US_TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(US_TRIG_PIN, LOW);
  unsigned long us = pulseIn(US_ECHO_PIN, HIGH, US_TIMEOUT_US);
  if (us == 0) return -1;                       // no echo in range = clear
  return (int)(us / 58UL);
}

bool isClose(int cm) { return cm > 0 && cm < OBSTACLE_CM; }

// ------------------------------------------------------------------------- movements
void finishMove(const char *status) {
  uint32_t elapsed = millis() - mv.startMs;
  if (elapsed > mv.duration) elapsed = mv.duration;
  brakeAll();
  mv.active = false;
  sendAck(mv.src, status, (int32_t)elapsed);
}

void startMove(uint8_t action, uint8_t speed, uint16_t duration, Source src) {
  if (mv.active) { sendAck(src, "ERR", -1); return; }                 // one move at a time
  if (!pcaAddr && !pcaInit()) {
    Serial.println(F("!! Motor shield (PCA9685) not found on I2C"));
    sendAck(src, "ERR", -1);
    return;
  }
  if (action == ACT_FWD) {                                            // don't start into a wall
    int cm = readDistanceCm();
    lastDistanceCm = cm; lastDistanceMs = millis(); lastPingMs = millis();
    if (isClose(cm)) { sendAck(src, "OBSTACLE", 0); return; }
  }
  mv.active = true; mv.action = action; mv.speed = speed; mv.duration = duration;
  mv.startMs = millis(); mv.src = src;
  closeCount = 0;
  driveAction(action, speed);
  Serial.print(F("MOVE ")); Serial.print(ACTION_NAMES[action]); Serial.print(' ');
  Serial.print(speed); Serial.print(' '); Serial.println(duration);
}

void stopCommand(Source src) {
  if (mv.active) {
    Source moveSrc = mv.src;
    finishMove("OK");                                  // closes the interrupted move
    if (src != moveSrc) sendAck(src, "OK", 0);         // STOP from the other port: answer it too
  } else {
    brakeAll();
    sendAck(src, "OK", 0);
  }
}

// --------------------------------------------------------------------- USB utilities
void printHelp() {
  Serial.println(F("Commands: [CMD:]ACTION,SPEED,DURATION_MS  e.g. FWD,160,1500"));
  Serial.println(F("ACTION = FWD BACK LEFT RIGHT ROT_L ROT_R STOP"));
  Serial.println(F("HELP | STATUS | DIST | TEST (each wheel forward 0.8 s: M1 FL, M2 RL, M3 RR, M4 FR)"));
}

void printStatus() {
  Serial.print(F("PCA9685: "));
  if (pcaAddr) { Serial.print(F("0x")); Serial.println(pcaAddr, HEX); } else Serial.println(F("NOT FOUND"));
  Serial.print(F("Distance cm: ")); Serial.println(readDistanceCm());
  Serial.print(F("Moving: ")); Serial.println(mv.active ? ACTION_NAMES[mv.action] : "no");
}

void wheelTest() {
  if (mv.active) { Serial.println(F("Busy")); return; }
  if (!pcaAddr && !pcaInit()) { Serial.println(F("!! Motor shield not found")); return; }
  const char *const names[] = {"M1 front-left", "M2 rear-left", "M3 rear-right", "M4 front-right"};
  for (uint8_t w = 0; w < 4; w++) {
    Serial.print(names[w]); Serial.println(F(" -> should roll FORWARD (else set its _INVERT to 1)"));
    setWheel(w, 160);
    delay(800);
    setWheel(w, 0);
    delay(400);
  }
  brakeAll();
  Serial.println(F("TEST done"));
}

// ------------------------------------------------------------------------ parsing
void handleLine(char *line, Source src) {
  // trim
  while (*line == ' ' || *line == '\t') line++;
  size_t n = strlen(line);
  while (n && (line[n - 1] == '\r' || line[n - 1] == ' ' || line[n - 1] == '\t')) line[--n] = '\0';
  if (n == 0) return;

  if (src == SRC_USB) {
    if (strcasecmp(line, "HELP") == 0)   { printHelp(); return; }
    if (strcasecmp(line, "STATUS") == 0) { printStatus(); return; }
    if (strcasecmp(line, "DIST") == 0)   { Serial.print(F("Distance cm: ")); Serial.println(readDistanceCm()); return; }
    if (strcasecmp(line, "TEST") == 0)   { wheelTest(); return; }
  }

  if (strncasecmp(line, "CMD:", 4) == 0) line += 4;
  else if (src == SRC_ESP) { sendAck(src, "ERR", -1); return; }

  // ACTION,SPEED,DURATION  (STOP alone is accepted too)
  char *comma1 = strchr(line, ',');
  if (comma1) *comma1 = '\0';
  uint8_t action = parseAction(line);
  if (action == ACT_STOP) { stopCommand(src); return; }
  if (action == ACT_INVALID || !comma1) { sendAck(src, "ERR", -1); return; }

  char *p = comma1 + 1, *end;
  long speed = strtol(p, &end, 10);
  if (end == p || *end != ',') { sendAck(src, "ERR", -1); return; }
  p = end + 1;
  long duration = strtol(p, &end, 10);
  if (end == p || *end != '\0') { sendAck(src, "ERR", -1); return; }
  if (speed < 0 || speed > 255 || duration < MIN_DURATION_MS || duration > MAX_DURATION_MS) {
    sendAck(src, "ERR", -1);
    return;
  }
  startMove(action, (uint8_t)speed, (uint16_t)duration, src);
}

void readPort(Stream &port, char *buf, uint8_t &len, bool &overflow, Source src) {
  while (port.available()) {
    char c = (char)port.read();
    if (c == '\n') {
      buf[len] = '\0';
      if (overflow) sendAck(src, "ERR", -1); else handleLine(buf, src);
      len = 0; overflow = false;
    } else if (len < CMD_LINE_MAX) {
      buf[len++] = c;
    } else {
      overflow = true;                         // too long: reject the whole line
    }
  }
}

// --------------------------------------------------------------------------- main
void setup() {
  Serial.begin(USB_BAUD);
  espSerial.begin(ESP_BAUD);
  pinMode(US_TRIG_PIN, OUTPUT);
  pinMode(US_ECHO_PIN, INPUT);
  digitalWrite(US_TRIG_PIN, LOW);

  Wire.begin();
  Wire.setClock(400000);
  if (pcaInit()) { Serial.print(F("PCA9685 at 0x")); Serial.println(pcaAddr, HEX); }
  else           { Serial.println(F("!! PCA9685 not found — check the shield / I2C")); }

  Serial.println(F("ThreeCore Arduino ready. Type HELP."));
  espSerial.print(F("BOOT\n"));                  // lets the ESP32 notice a reset
}

void loop() {
  readPort(espSerial, espLine, espLen, espOverflow, SRC_ESP);
  readPort(Serial, usbLine, usbLen, usbOverflow, SRC_USB);

  uint32_t now = millis();

  if (mv.active) {
    // 1) watchdog: stop exactly when the requested time is over
    if (now - mv.startMs >= mv.duration) {
      finishMove("OK");
    }
    // 2) safety: obstacle in front while driving forward
    else if (mv.action == ACT_FWD && now - lastPingMs >= US_PERIOD_MS) {
      lastPingMs = now;
      lastDistanceCm = readDistanceCm();
      lastDistanceMs = millis();
      closeCount = isClose(lastDistanceCm) ? closeCount + 1 : 0;
      if (closeCount >= OBSTACLE_CONFIRM) {
        Serial.print(F("OBSTACLE at ")); Serial.print(lastDistanceCm); Serial.println(F(" cm"));
        finishMove("OBSTACLE");
      }
    }
  } else if (now - lastPingMs >= US_IDLE_PERIOD_MS) {
    lastPingMs = now;                               // keep a fresh reading while idle
    lastDistanceCm = readDistanceCm();
    lastDistanceMs = millis();
  }

  if (braking && (int32_t)(millis() - brakeUntil) >= 0) coastAll();
}
