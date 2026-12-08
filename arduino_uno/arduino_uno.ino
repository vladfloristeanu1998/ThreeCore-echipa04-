/*
 * ThreeCore — Tier 1: Arduino Uno + QGPMaker MotorShield V5.3 (4x TB67H450 via PCA9685)
 * ---------------------------------------------------------------------------------
 *  - Omnidirectional Mecanum moves: FWD, BACK, LEFT, RIGHT, ROT_L, ROT_R, STOP
 *  - Gentle start: every move ramps its speed up over RAMP_MS (less wheel slip and drift)
 *  - Watchdog: every move stops by itself once the motors ran for duration_ms (and on STOP)
 *  - HC-SR04 on the front (D2/D3) + buzzer (D8):
 *      * collision avoidance during FWD, readings median-filtered:
 *          - a WALL / STAND (approached gradually, does not move) closer than OBSTACLE_CM
 *            -> the robot stops quietly at once (ACK:OBSTACLE): waiting would not help
 *          - a PERSON / object that appears suddenly -> pause, wait WAIT_BEFORE_BUZZ_MS,
 *            then beep until the way is clear (> OBSTACLE_CLEAR_CM), then finish the
 *            remaining distance; after BLOCKED_GIVE_UP_MS the move is cancelled (ACK:OBSTACLE)
 *      * APPROACH: drive forward/back until the exhibit stand is exactly TARGET cm away
 *      * DIST: current distance reading (for position correction on the laptop)
 *  - Rolling-ball tilt switch (D6): robot tipped over -> motors off at once, two-tone alarm on the
 *    buzzer, movement commands refused (ACK:ROLLOVER) until it is back on its wheels; the ESP32
 *    is told (EVT:ROLLOVER). STOP silences the alarm.
 *  - UART link to the ESP32 bridge (SoftwareSerial, 9600 bps, '\n'-terminated)
 *
 *  ESP32 -> Arduino
 *    CMD:<ACTION>,<SPEED 0-255>,<DURATION_MS 100-10000>   timed move (Contract 3)
 *    CMD:STOP,0,0                                         stop now
 *    CMD:APPROACH,<SPEED>,<MAX_MS 100-10000>,<TARGET_CM>  stop exactly TARGET_CM before the object ahead
 *    CMD:DIST,0,0                                         ask for the current distance
 *  Arduino -> ESP32
 *    ACK:OK,<elapsed_ms>            timed move finished / interrupted by STOP
 *    ACK:OBSTACLE,<elapsed_ms>      FWD ended at a wall/stand, or blocked longer than BLOCKED_GIVE_UP_MS
 *    ACK:OK,<elapsed_ms>,<cm>       APPROACH reached the target distance (cm = final reading)
 *    ACK:TIMEOUT,<elapsed_ms>,<cm>  APPROACH used MAX_MS without reaching it (cm = -1: nothing seen)
 *    ACK:ERR                        invalid command / busy / motor shield missing
 *    DIST:<cm>                      reply to CMD:DIST (-1 = nothing within ~2 m)
 *    EVT:PAUSED,<cm> | EVT:BUZZER | EVT:RESUMED   FWD waiting for an obstacle (informational)
 *    EVT:WALL,<cm>                  sent right before ACK:OBSTACLE when it stopped at a wall/stand
 *    EVT:ROLLOVER,1 | EVT:ROLLOVER,0 robot tipped over (repeated every 2 s) / back on its wheels
 *    ACK:ROLLOVER,<elapsed_ms>[,<cm>]  move ended / refused because the robot is tipped over
 *    BOOT                           sent once after every reset
 *  elapsed_ms is "full-speed-equivalent" motor time: pauses are excluded and the slower gentle
 *  start is compensated (the move runs a few ms longer), so distance = elapsed / ms-per-cm holds
 *  exactly and the laptop's dead reckoning stays correct.
 *
 *  STOP while a move runs -> exactly ONE reply (ACK:OK,<elapsed>[,<cm>]) that closes that move.
 *  STOP while idle        -> "ACK:OK,0".
 *
 *  USB Serial Monitor (115200 baud, "Newline"): same commands with or without "CMD:"
 *  (e.g. "FWD,160,1500", "APPROACH,120,6000,15"), plus HELP, STATUS, DIST, BEEP, SONAR, TILT
 *  (prints every reading), TEST (spins each wheel forward in turn) and TRIM (e.g. "TRIM M3 112").
 *  Any line ending works (Newline, Carriage return, Both, or none).
 *
 *  No external libraries: the PCA9685 is driven directly over I2C (A4 = SDA, A5 = SCL).
 */

#include <Wire.h>
#include <SoftwareSerial.h>
#include <stdlib.h>
#include <string.h>

// =============================== CONFIGURATION ===================================
// --- UART to ESP32 ---------------------------------------------------------------------
#define ESP_RX_PIN        A2      // Arduino RX  <-  ESP32 GPIO17 (TX2), 3.3 V is enough
#define ESP_TX_PIN        A3      // Arduino TX  ->  1k/2k divider  ->  ESP32 GPIO16 (RX2)
#define ESP_BAUD          9600
#define USB_BAUD          115200

// --- HC-SR04 ultrasonic sensor (front) -------------------------------------------------
#define US_TRIG_PIN       2
#define US_ECHO_PIN       3
#define US_TIMEOUT_US     12000UL // ~2 m: no echo within this time = nothing in range
#define US_FAST_PERIOD_MS 60      // ping interval while driving forward / approaching / paused
#define US_IDLE_PERIOD_MS 200     // ping interval otherwise (keeps DIST fresh)
#define US_MIN_VALID_CM   3       // readings below this are glitches (sensor blind zone)

// --- Collision avoidance (FWD moves) -----------------------------------------------------
// All decisions use the median of the last 3 readings, so single glitches are ignored.
#define OBSTACLE_CM         25    // something closer than this blocks a FWD move (robot ends ~15 cm away)
#define OBSTACLE_CLEAR_CM   30    // ...and the way counts as clear again only beyond this (hysteresis)
#define OBSTACLE_CONFIRM    4     // this many raw readings in a row must ALL be close...
#define OBSTACLE_AGREE_CM   4     // ...and each differ from the previous by at most this (a real object
                                  //    changes ~2 cm per reading as the robot drives; motor noise and
                                  //    floor reflections jump around randomly)
#define CLEAR_CONFIRM       4     // consecutive clear readings before continuing (~0.25 s)
#define WAIT_BEFORE_BUZZ_MS 5000  // wait silently this long, then start beeping
#define BLOCKED_GIVE_UP_MS  30000 // still blocked after this -> cancel the move (ACK:OBSTACLE)
// Wall / stand (static) vs. person (appears suddenly):
#define STATIC_TRACK_PINGS  4     // object seen coming closer smoothly for >= this many readings = static
#define STATIC_MAX_STEP_CM  6     // max change per reading that still counts as "smooth" (robot ~2 cm/reading)
#define STATIC_STABLE_CM    2     // readings within this of each other = not moving
#define STATIC_STABLE_PINGS 6     // stable this many readings (~0.36 s) to decide "static" while paused
#define STATIC_CHANGED_CM   5     // paused: the thing in front changed by more than this = person left

// --- Buzzer (passive, driven with tone()) ------------------------------------------------
#define BUZZER_PIN        8
#define BUZZER_HZ         2000
#define BEEP_ON_MS        200
#define BEEP_OFF_MS       300

// --- APPROACH (precise stop in front of an exhibit stand) --------------------------------
#define APPROACH_TOL_CM     1     // stop when |distance - target| <= this
#define APPROACH_SLOW_ZONE  12    // within target + this many cm: drive at APPROACH_SLOW_PWM
#define APPROACH_SLOW_PWM   90    // slow final approach (raise if the motors stall)
#define APPROACH_MIN_CM     5     // targets below this are rejected (sensor blind zone ~3 cm)

// --- Tilt switch: roll-over detection ----------------------------------------------------
// 4-pin rolling-ball switch: one leg to D6, one leg to GND (internal pull-up is used). If TILT
// never changes, the two legs you used are connected inside the switch: use the other pair.
#define TILT_PIN            6
#define TILT_UPRIGHT_LEVEL  -1    // -1 = learn at power-up (robot must stand on its wheels), or LOW / HIGH
#define TILT_SAMPLE_MS      10
#define TILT_CONFIRM_MS     600   // tilted ~this long (short rattling while driving ignored) = rolled over
#define UPRIGHT_CONFIRM_MS  1500  // upright this long without interruption = back on its wheels
#define ROLLOVER_REPEAT_MS  2000  // repeat EVT:ROLLOVER,1 while tipped over (a lost line is recovered)
#define ROLLOVER_ALARM      1     // 1 = siren on the buzzer while tipped over, 0 = silent
#define ROLLOVER_HZ_HIGH    2500  // two-tone siren (sounds different from the obstacle beeps)
#define ROLLOVER_HZ_LOW     1500
#define ROLLOVER_TONE_MS    150
#define STOP_MUTES_ALARM    1     // STOP (website / laptop / Serial) silences the siren until next time

// --- Motor shield ------------------------------------------------------------------------
#define PCA9685_ADDR      0x00    // 0x00 = auto-detect (tries 0x60..0x63, 0x40..0x43)
#define PWM_FREQ_HZ       1600
#define BRAKE_MS          150     // active brake after every stop, then coast

// --- Per-wheel power correction (percent of the requested speed) ----------------------------
// Compensates motors that are weaker/stronger than the others (robot drifts instead of going
// straight). >100 = more power for that wheel. Tune live with "TRIM M3 112" in the Serial
// Monitor, then copy the final values here (live changes are lost on reset).
#define M1_TRIM_PCT       100     // front-left
#define M2_TRIM_PCT       100     // rear-left
#define M3_TRIM_PCT       100     // rear-right
#define M4_TRIM_PCT       100     // front-right
#define TRIM_MIN_PCT      50
#define TRIM_MAX_PCT      150

// --- Gentle start (soft start) -----------------------------------------------------------
// Every move starts at RAMP_START_PWM and rises linearly to the requested speed in RAMP_MS.
// The ramp is part of duration_ms, so the laptop's calibration (ms per cm / per degree)
// already includes it — re-measure the calibration after changing these values.
#define RAMP_MS           150     // 0 = off (instant start)
#define RAMP_START_PWM    60      // below ~50-60 the motors barely turn, so start here
#define RAMP_STEP_MS      10      // speed update interval during the ramp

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

// --- Command limits ----------------------------------------------------------------------
#define MIN_DURATION_MS   100
#define MAX_DURATION_MS   10000
#define CMD_LINE_MAX      40
// ===========================================================================================

SoftwareSerial espSerial(ESP_RX_PIN, ESP_TX_PIN);

// Wheel order used by the mixing table: front-left, rear-left, rear-right, front-right
enum Wheel : uint8_t { FL = 0, RL = 1, RR = 2, FR = 3 };
const uint8_t WHEEL_IN1[4]    = {M1_IN1, M2_IN1, M3_IN1, M4_IN1};
const uint8_t WHEEL_IN2[4]    = {M1_IN2, M2_IN2, M3_IN2, M4_IN2};
const bool    WHEEL_INVERT[4] = {M1_INVERT, M2_INVERT, M3_INVERT, M4_INVERT};
uint8_t       wheelTrim[4]    = {M1_TRIM_PCT, M2_TRIM_PCT, M3_TRIM_PCT, M4_TRIM_PCT};

enum Action : uint8_t { ACT_FWD, ACT_BACK, ACT_LEFT, ACT_RIGHT, ACT_ROT_L, ACT_ROT_R, ACT_STOP,
                        ACT_APPROACH, ACT_DIST, ACT_INVALID };
const char *const ACTION_NAMES[] = {"FWD", "BACK", "LEFT", "RIGHT", "ROT_L", "ROT_R", "STOP",
                                    "APPROACH", "DIST"};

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
enum Phase  : uint8_t { PH_DRIVING, PH_PAUSED };

struct Move {
  bool     active;
  uint8_t  action;      // ACT_FWD..ACT_ROT_R, or ACT_APPROACH
  uint8_t  speed;
  uint16_t duration;    // timed moves: motor time; APPROACH: max motor time
  uint32_t runMs;       // full-speed-equivalent motor time of the finished driving phases
  uint16_t segRamp;     // ramp length of the current driving phase (for the time compensation)
  uint32_t segStart;    // start of the current driving phase
  Phase    phase;
  Source   src;
  // collision avoidance
  uint32_t pauseStart;
  uint8_t  clearCount;
  bool     buzzing;
  bool     startedBlocked; // something was already in front when the move started
  int      pauseCm;        // filtered distance when the pause began
  uint8_t  stableCount;    // consecutive paused readings that did not change
  // approach
  uint8_t  target;
  uint8_t  driveAction; // ACT_FWD / ACT_BACK currently applied during APPROACH
  uint8_t  drivePwm;
} mv;

uint8_t  pcaAddr = 0;
uint32_t brakeUntil = 0;
bool     braking = false;
uint32_t lastPingMs = 0;
int      lastDistanceCm = -1;          // -1 = nothing within range
int      distHistory[3] = {-1, -1, -1}; // last readings, for the median filter
int      filteredCm = -1;              // median of distHistory
int      rawHist[OBSTACLE_CONFIRM];    // last raw readings (newest last), for the obstacle check
uint8_t  rawCount = 0;
int      prevMed = -1;                 // previous filtered reading (wall/person classification)
uint8_t  smoothCount = 0;              // consecutive readings with a smooth approach
bool     sonarDebug = false;           // "SONAR" on USB: print every reading
uint16_t rampLen = 0;                  // ramp length of the current driving phase (0 = none)
uint32_t lastRampMs = 0;
bool     beepOn = false;
uint32_t beepToggleMs = 0;

int      tiltUprightLevel = LOW;       // learned at power-up (or TILT_UPRIGHT_LEVEL)
int16_t  tiltScore = 0;                // grows while tilted, shrinks (faster) while upright
bool     rolledOver = false;
uint32_t lastTiltSampleMs = 0;
uint32_t uprightSinceMs = 0;
uint32_t lastRolloverEvtMs = 0;
uint8_t  uprightEvtRepeats = 0;        // EVT:ROLLOVER,0 is sent twice
bool     alarmMuted = false;           // roll-over siren silenced with STOP
bool     alarmHigh = false;
uint32_t alarmToggleMs = 0;

void approachStep(int cm);             // defined below
void printTilt();                      // defined below

char espLine[CMD_LINE_MAX + 1]; uint8_t espLen = 0; bool espOverflow = false;
char usbLine[CMD_LINE_MAX + 1]; uint8_t usbLen = 0; bool usbOverflow = false;
uint32_t usbLastCharMs = 0;            // "No line ending" in the Serial Monitor: flush after a pause

// ------------------------------------------------------------------------------ helpers
Stream &out(Source s) { return s == SRC_ESP ? (Stream &)espSerial : (Stream &)Serial; }

// "ACK:<status>[,<elapsed>[,<cm>]]"  (elapsed < 0: omitted; withCm: append cm)
void sendAckFull(Source s, const char *status, int32_t elapsed, bool withCm, int cm) {
  Stream &o = out(s);
  o.print(F("ACK:"));
  o.print(status);
  if (elapsed >= 0) { o.print(','); o.print(elapsed); }
  if (withCm)       { o.print(','); o.print(cm); }
  o.print('\n');
  if (s == SRC_ESP) {                        // mirror to USB for debugging
    Serial.print(F("-> ESP ACK:")); Serial.print(status);
    if (elapsed >= 0) { Serial.print(','); Serial.print(elapsed); }
    if (withCm)       { Serial.print(','); Serial.print(cm); }
    Serial.println();
  }
}

// Informational event for the ESP32 (only sent when the move came from the ESP32)
void sendEvent(const char *name, int value, bool withValue) {
  Serial.print(F("EVT:")); Serial.print(name);
  if (withValue) { Serial.print(','); Serial.print(value); }
  Serial.println();
  if (!mv.active || mv.src != SRC_ESP) return;
  espSerial.print(F("EVT:")); espSerial.print(name);
  if (withValue) { espSerial.print(','); espSerial.print(value); }
  espSerial.print('\n');
}

void sendAck(Source s, const char *status, int32_t elapsed) { sendAckFull(s, status, elapsed, false, -1); }

// Event that goes to the ESP32 whatever the source of the current move (e.g. roll-over)
void sendEventAlways(const char *name, int value) {
  Serial.print(F("EVT:")); Serial.print(name); Serial.print(','); Serial.println(value);
  espSerial.print(F("EVT:")); espSerial.print(name); espSerial.print(','); espSerial.print(value); espSerial.print('\n');
}

uint8_t parseAction(const char *s) {
  for (uint8_t i = 0; i < ACT_INVALID; i++) {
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

// Requested speed scaled by the wheel's power correction (capped at 255)
int16_t trimmed(uint8_t w, uint8_t speed) {
  uint16_t s = (uint16_t)speed * wheelTrim[w] / 100;
  return s > 255 ? 255 : (int16_t)s;
}

void driveAction(uint8_t action, uint8_t speed) {
  for (uint8_t w = 0; w < 4; w++) setWheel(w, MIX[action][w] * trimmed(w, speed));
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

// ---------------------------------------------------------------------------- buzzer
void buzzerOff() {
  noTone(BUZZER_PIN);
  digitalWrite(BUZZER_PIN, LOW);
  beepOn = false;
}

// Non-blocking beep pattern, call every loop while it should beep
void buzzerUpdate(uint32_t now) {
  if (now - beepToggleMs >= (beepOn ? BEEP_ON_MS : BEEP_OFF_MS)) {
    beepToggleMs = now;
    beepOn = !beepOn;
    if (beepOn) tone(BUZZER_PIN, BUZZER_HZ); else noTone(BUZZER_PIN);
  }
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
  int cm = (int)(us / 58UL);
  return cm < US_MIN_VALID_CM ? -1 : cm;        // impossible values are glitches
}

// True if the last OBSTACLE_CONFIRM raw readings are all close and consistent with each other
bool consistentlyClose() {
  if (rawCount < OBSTACLE_CONFIRM) return false;
  for (uint8_t i = 0; i < OBSTACLE_CONFIRM; i++) {
    int r = rawHist[i];
    if (r <= 0 || r >= OBSTACLE_CM) return false;
    if (i && abs(r - rawHist[i - 1]) > OBSTACLE_AGREE_CM) return false;
  }
  return true;
}

// Ping, store, and return the median of the last 3 readings (removes single glitches)
int pingFiltered() {
  lastDistanceCm = readDistanceCm();
  lastPingMs = millis();
  for (uint8_t i = 1; i < OBSTACLE_CONFIRM; i++) rawHist[i - 1] = rawHist[i];
  rawHist[OBSTACLE_CONFIRM - 1] = lastDistanceCm;
  if (rawCount < OBSTACLE_CONFIRM) rawCount++;
  distHistory[0] = distHistory[1];
  distHistory[1] = distHistory[2];
  distHistory[2] = lastDistanceCm;
  // treat "nothing in range" as very far for the median
  int a = distHistory[0] < 0 ? 9999 : distHistory[0];
  int b = distHistory[1] < 0 ? 9999 : distHistory[1];
  int c = distHistory[2] < 0 ? 9999 : distHistory[2];
  int m = (a > b) ? ((b > c) ? b : (a > c ? c : a)) : ((a > c) ? a : (b > c ? c : b));
  filteredCm = m >= 9999 ? -1 : m;
  return filteredCm;
}

void resetDistHistory() { distHistory[0] = distHistory[1] = distHistory[2] = -1; filteredCm = -1; rawCount = 0; }

bool isClose(int cm) { return cm > 0 && cm < OBSTACLE_CM; }

// ------------------------------------------------------------------------- movements
// Time "lost" by the gentle start after t ms of a phase with ramp length len: the ramp goes
// linearly from RAMP_START_PWM to the full speed, so it covers less distance than full speed.
uint32_t rampDeficit(uint32_t t, uint16_t len, uint8_t speed) {
  if (!len || speed <= RAMP_START_PWM) return 0;
  if (t > len) t = len;
  // distance-equivalent time of the ramp part = integral of pwm(t)/speed dt
  uint32_t equiv = ((uint32_t)RAMP_START_PWM * t + (uint32_t)(speed - RAMP_START_PWM) * t * t / (2UL * len)) / speed;
  return t - equiv;
}

// Full-speed-equivalent motor time (pauses excluded, gentle start compensated)
uint32_t motorTime(uint32_t now) {
  if (mv.phase != PH_DRIVING) return mv.runMs;
  uint32_t t = now - mv.segStart;
  return mv.runMs + t - rampDeficit(t, mv.segRamp, mv.speed);
}

// Start (or continue) driving, with the gentle start ramp
void beginDriving(uint32_t now) {
  mv.phase = PH_DRIVING;
  mv.segStart = now;
  uint32_t remaining = mv.duration > mv.runMs ? mv.duration - mv.runMs : 0;
  rampLen = RAMP_MS;
  if (rampLen > remaining / 3) rampLen = remaining / 3;
  if (rampLen > 0 && mv.speed > RAMP_START_PWM) {
    driveAction(mv.action, RAMP_START_PWM);
    lastRampMs = now;
  } else {
    rampLen = 0;
    driveAction(mv.action, mv.speed);
  }
  mv.segRamp = rampLen;
}

void finishMove(const char *status) {
  uint32_t elapsed = motorTime(millis());
  if (elapsed > mv.duration) elapsed = mv.duration;
  rampLen = 0;
  buzzerOff();
  mv.buzzing = false;
  brakeAll();
  mv.active = false;
  if (mv.action == ACT_APPROACH) sendAckFull(mv.src, status, (int32_t)elapsed, true, filteredCm);
  else                           sendAck(mv.src, status, (int32_t)elapsed);
}

void pauseForObstacle(uint32_t now, int cm) {
  if (mv.phase == PH_DRIVING) mv.runMs = motorTime(now);
  mv.phase = PH_PAUSED;
  mv.pauseStart = now;
  mv.clearCount = 0;
  mv.stableCount = 0;
  mv.pauseCm = cm;
  mv.buzzing = false;
  rampLen = 0;
  brakeAll();
  Serial.print(F("OBSTACLE at ")); Serial.print(cm); Serial.println(F(" cm -> waiting"));
  sendEvent("PAUSED", cm, true);
}

// A wall/stand ahead: waiting would not help -> end the move quietly
void stopAtStatic(int cm) {
  Serial.print(F("WALL/STAND at ")); Serial.print(cm); Serial.println(F(" cm -> stop"));
  sendEvent("WALL", cm, true);                     // lets the ESP32 tell the laptop why it stopped
  finishMove("OBSTACLE");
}

// Track how smoothly the distance ahead shrinks (a wall comes closer at the robot's speed,
// a person stepping in makes the distance jump)
void trackApproach(int med) {
  if (med > 0 && prevMed > 0) {
    int step = prevMed - med;                       // > 0: getting closer
    if (step >= -STATIC_STABLE_CM && step <= STATIC_MAX_STEP_CM) { if (smoothCount < 255) smoothCount++; }
    else smoothCount = 0;
  } else {
    smoothCount = 0;
  }
  prevMed = med;
}

bool isClear(int med) { return med < 0 || med >= OBSTACLE_CLEAR_CM; }

void sonarPrint(int raw, int med) {
  if (!sonarDebug) return;
  Serial.print(F("sonar raw=")); Serial.print(raw); Serial.print(F(" med=")); Serial.print(med);
  Serial.print(F(" smooth=")); Serial.print(smoothCount);
  if (mv.active) Serial.print(mv.phase == PH_PAUSED ? F(" PAUSED") : F(" driving"));
  Serial.println();
}

bool ensureShield(Source src) {
  if (pcaAddr || pcaInit()) return true;
  Serial.println(F("!! Motor shield (PCA9685) not found on I2C"));
  sendAck(src, "ERR", -1);
  return false;
}

void startMove(uint8_t action, uint8_t speed, uint16_t duration, Source src) {
  if (mv.active) { sendAck(src, "ERR", -1); return; }                 // one move at a time
  if (rolledOver) { sendAck(src, "ROLLOVER", 0); return; }            // tipped over: never drive
  if (!ensureShield(src)) return;
  uint32_t now = millis();
  mv.active = true; mv.action = action; mv.speed = speed; mv.duration = duration;
  mv.runMs = 0; mv.segRamp = 0; mv.src = src; mv.buzzing = false;
  Serial.print(F("MOVE ")); Serial.print(ACTION_NAMES[action]); Serial.print(' ');
  Serial.print(speed); Serial.print(' '); Serial.println(duration);

  mv.startedBlocked = false;
  if (action == ACT_FWD) {                                            // don't start into an obstacle
    resetDistHistory();
    for (uint8_t i = 0; i < 3; i++) { if (i) delay(15); pingFiltered(); }
    prevMed = filteredCm; smoothCount = 0;
    // Something already visible and not moving before we even start (e.g. a wall 30 cm ahead):
    // count it as static from the start, so reaching it later stops quietly.
    int lo = distHistory[0], hi = distHistory[0];
    for (uint8_t i = 1; i < 3; i++) { if (distHistory[i] < lo) lo = distHistory[i]; if (distHistory[i] > hi) hi = distHistory[i]; }
    if (lo > 0 && hi - lo <= STATIC_STABLE_CM) smoothCount = STATIC_TRACK_PINGS;
    now = millis();
    if (isClose(filteredCm)) {
      // Something is already in front. Wait and watch: if it doesn't move it is a wall/stand
      // (-> ACK:OBSTACLE,0 after ~0.4 s), if it goes away the move starts.
      mv.startedBlocked = true;
      mv.phase = PH_DRIVING; mv.segStart = now;
      pauseForObstacle(now, filteredCm);
      return;
    }
  }
  beginDriving(now);
}

void startApproach(uint8_t speed, uint16_t maxMs, uint8_t target, Source src) {
  if (mv.active) { sendAck(src, "ERR", -1); return; }
  if (rolledOver) { sendAckFull(src, "ROLLOVER", 0, true, -1); return; }
  if (!ensureShield(src)) return;
  mv.active = true; mv.action = ACT_APPROACH; mv.speed = speed; mv.duration = maxMs;
  mv.runMs = 0; mv.segRamp = 0; mv.src = src; mv.target = target; mv.buzzing = false;
  mv.phase = PH_DRIVING; mv.segStart = millis();
  mv.driveAction = ACT_INVALID; mv.drivePwm = 0;
  rampLen = 0;
  resetDistHistory();
  for (uint8_t i = 0; i < 3; i++) { pingFiltered(); delay(15); }     // prime the median filter
  Serial.print(F("APPROACH to ")); Serial.print(target); Serial.println(F(" cm"));
  mv.segStart = millis();
  approachStep(pingFiltered());
}

// One control step of APPROACH, given the filtered distance
void approachStep(int cm) {
  uint8_t dirAction;
  uint8_t pwm;
  if (cm < 0) {                                      // nothing in range yet: keep searching forward
    dirAction = ACT_FWD; pwm = mv.speed;
  } else {
    int err = cm - (int)mv.target;
    if (err <= APPROACH_TOL_CM && err >= -APPROACH_TOL_CM) { finishMove("OK"); return; }
    if (err > 0) { dirAction = ACT_FWD;  pwm = err > APPROACH_SLOW_ZONE ? mv.speed : APPROACH_SLOW_PWM; }
    else         { dirAction = ACT_BACK; pwm = APPROACH_SLOW_PWM; }
    if (pwm > mv.speed) pwm = mv.speed;
  }
  if (dirAction != mv.driveAction || pwm != mv.drivePwm) {
    mv.driveAction = dirAction; mv.drivePwm = pwm;
    driveAction(dirAction, pwm);
  }
}

void stopCommand(Source src) {
  if (rolledOver && STOP_MUTES_ALARM) alarmMuted = true;   // silence the roll-over siren
  if (mv.active) {
    Source moveSrc = mv.src;
    finishMove("OK");                                  // closes the interrupted move
    if (src != moveSrc) sendAck(src, "OK", 0);         // STOP from the other port: answer it too
  } else {
    buzzerOff();
    brakeAll();
    sendAck(src, "OK", 0);
  }
}

void distCommand(Source src) {
  // a reading is taken at least every US_IDLE_PERIOD_MS; refresh if it is getting old
  if (millis() - lastPingMs > 100) pingFiltered();
  Stream &o = out(src);
  o.print(F("DIST:")); o.print(lastDistanceCm); o.print('\n');
}

// --------------------------------------------------------------------- USB utilities
void printTrim() {
  Serial.print(F("TRIM %  M1(FL)=")); Serial.print(wheelTrim[0]);
  Serial.print(F("  M2(RL)=")); Serial.print(wheelTrim[1]);
  Serial.print(F("  M3(RR)=")); Serial.print(wheelTrim[2]);
  Serial.print(F("  M4(FR)=")); Serial.println(wheelTrim[3]);
  Serial.println(F("(copy the final values into Mx_TRIM_PCT at the top of the sketch)"));
}

// "TRIM" or "TRIM M3 112" / "TRIM 3 112"
void trimCommand(char *args) {
  while (*args == ' ') args++;
  if (*args == '\0') { printTrim(); return; }
  if (*args == 'M' || *args == 'm') args++;
  char *end;
  long motor = strtol(args, &end, 10);
  long pct = strtol(end, &end, 10);
  if (motor < 1 || motor > 4 || pct < TRIM_MIN_PCT || pct > TRIM_MAX_PCT) {
    Serial.println(F("Usage: TRIM M<1-4> <50-150>   e.g. TRIM M3 112"));
    return;
  }
  wheelTrim[motor - 1] = (uint8_t)pct;
  if (mv.active && mv.phase == PH_DRIVING && rampLen == 0) {   // apply at once if moving
    if (mv.action == ACT_APPROACH) { if (mv.driveAction <= ACT_BACK) driveAction(mv.driveAction, mv.drivePwm); }
    else driveAction(mv.action, mv.speed);
  }
  printTrim();
}

void printHelp() {
  Serial.println(F("Commands: [CMD:]ACTION,SPEED,DURATION_MS  e.g. FWD,160,1500"));
  Serial.println(F("ACTION = FWD BACK LEFT RIGHT ROT_L ROT_R STOP"));
  Serial.println(F("APPROACH,SPEED,MAX_MS,TARGET_CM  e.g. APPROACH,120,6000,15"));
  Serial.println(F("HELP | STATUS | DIST | BEEP | TILT | SONAR (print readings) | TEST (each wheel forward 0.8 s)"));
  Serial.println(F("TRIM (show) | TRIM M3 112 (wheel power in %, 50-150; >100 = stronger)"));
}

void printStatus() {
  Serial.print(F("PCA9685: "));
  if (pcaAddr) { Serial.print(F("0x")); Serial.println(pcaAddr, HEX); } else Serial.println(F("NOT FOUND"));
  Serial.print(F("Distance cm: ")); Serial.println(readDistanceCm());
  Serial.print(F("Moving: "));
  if (!mv.active) Serial.println(F("no"));
  else {
    Serial.print(ACTION_NAMES[mv.action]);
    Serial.println(mv.phase == PH_PAUSED ? F(" (paused: obstacle)") : F(""));
  }
  printTilt();
  printTrim();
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
bool parseLong(char *&p, long &value, char expectedEnd) {
  char *end;
  value = strtol(p, &end, 10);
  if (end == p || *end != expectedEnd) return false;
  p = end + (expectedEnd ? 1 : 0);
  return true;
}

void handleLine(char *line, Source src) {
  // trim
  while (*line == ' ' || *line == '\t') line++;
  size_t n = strlen(line);
  while (n && (line[n - 1] == '\r' || line[n - 1] == ' ' || line[n - 1] == '\t')) line[--n] = '\0';
  if (n == 0) return;

  if (src == SRC_USB) {
    if (strcasecmp(line, "HELP") == 0)   { printHelp(); return; }
    if (strcasecmp(line, "STATUS") == 0) { printStatus(); return; }
    if (strcasecmp(line, "TEST") == 0)   { wheelTest(); return; }
    if (strcasecmp(line, "BEEP") == 0)   { tone(BUZZER_PIN, BUZZER_HZ, 300); return; }
    if (strcasecmp(line, "TILT") == 0)   { printTilt(); return; }
    if (strcasecmp(line, "SONAR") == 0)  {
      sonarDebug = !sonarDebug;
      Serial.println(sonarDebug ? F("SONAR printing ON (type SONAR again to stop)") : F("SONAR printing OFF"));
      return;
    }
    if (strncasecmp(line, "TRIM", 4) == 0) { trimCommand(line + 4); return; }
  }

  if (strncasecmp(line, "CMD:", 4) == 0) line += 4;
  else if (src == SRC_ESP) { sendAck(src, "ERR", -1); return; }

  // ACTION[,...]
  char *comma1 = strchr(line, ',');
  if (comma1) *comma1 = '\0';
  uint8_t action = parseAction(line);
  if (action == ACT_STOP) { stopCommand(src); return; }
  if (action == ACT_DIST) { distCommand(src); return; }
  if (action == ACT_INVALID || !comma1) { sendAck(src, "ERR", -1); return; }

  char *p = comma1 + 1;
  long speed, duration, target = 0;
  if (!parseLong(p, speed, ',')) { sendAck(src, "ERR", -1); return; }
  if (action == ACT_APPROACH) {
    if (!parseLong(p, duration, ',') || !parseLong(p, target, '\0')) { sendAck(src, "ERR", -1); return; }
  } else if (!parseLong(p, duration, '\0')) { sendAck(src, "ERR", -1); return; }

  if (speed < 0 || speed > 255 || duration < MIN_DURATION_MS || duration > MAX_DURATION_MS) {
    sendAck(src, "ERR", -1);
    return;
  }
  if (action == ACT_APPROACH) {
    if (target < APPROACH_MIN_CM || target > 200) { sendAck(src, "ERR", -1); return; }
    startApproach((uint8_t)speed, (uint16_t)duration, (uint8_t)target, src);
    return;
  }
  startMove(action, (uint8_t)speed, (uint16_t)duration, src);
}

void endLine(char *buf, uint8_t &len, bool &overflow, Source src) {
  buf[len] = '\0';
  if (overflow) sendAck(src, "ERR", -1);
  else if (len) handleLine(buf, src);
  len = 0; overflow = false;
}

// Lines end with '\n' or '\r' (any Serial Monitor setting); "CR LF" gives one line, not two
void readPort(Stream &port, char *buf, uint8_t &len, bool &overflow, Source src) {
  while (port.available()) {
    char c = (char)port.read();
    if (src == SRC_USB) usbLastCharMs = millis();
    if (c == '\n' || c == '\r') {
      endLine(buf, len, overflow, src);
    } else if (len < CMD_LINE_MAX) {
      buf[len++] = c;
    } else {
      overflow = true;                         // too long: reject the whole line
    }
  }
}

// ----------------------------------------------------------------------- tilt switch
void tiltInit() {
  pinMode(TILT_PIN, INPUT_PULLUP);
  if (TILT_UPRIGHT_LEVEL == LOW || TILT_UPRIGHT_LEVEL == HIGH) { tiltUprightLevel = TILT_UPRIGHT_LEVEL; return; }
  uint8_t high = 0;                                   // learn: majority of 20 readings over ~100 ms
  for (uint8_t i = 0; i < 20; i++) { if (digitalRead(TILT_PIN) == HIGH) high++; delay(5); }
  tiltUprightLevel = high >= 10 ? HIGH : LOW;
  Serial.print(F("Tilt switch: upright = ")); Serial.println(tiltUprightLevel == HIGH ? F("HIGH") : F("LOW"));
}

void onRolledOver() {
  rolledOver = true;
  Serial.println(F("!! ROLLED OVER -> motors off"));
  if (mv.active) finishMove("ROLLOVER");             // closes the running move (ACK:ROLLOVER,...)
  else { buzzerOff(); brakeAll(); }
  sendEventAlways("ROLLOVER", 1);
  lastRolloverEvtMs = millis();
  alarmMuted = false;                                 // siren starts (see updateAlarm)
  alarmToggleMs = 0;
}

// Two-tone siren while tipped over (non-blocking, called every loop)
void updateAlarm(uint32_t now) {
  if (!ROLLOVER_ALARM || !rolledOver || alarmMuted) return;
  if (alarmToggleMs && now - alarmToggleMs < ROLLOVER_TONE_MS) return;
  alarmToggleMs = now ? now : 1;
  alarmHigh = !alarmHigh;
  tone(BUZZER_PIN, alarmHigh ? ROLLOVER_HZ_HIGH : ROLLOVER_HZ_LOW);
}

void onUpright() {
  rolledOver = false;
  tiltScore = 0;
  buzzerOff();                                        // siren off
  Serial.println(F("Back on its wheels"));
  sendEventAlways("ROLLOVER", 0);
  uprightEvtRepeats = 1;                              // send it once more a bit later
  lastRolloverEvtMs = millis();
}

void updateTilt(uint32_t now) {
  if (now - lastTiltSampleMs < TILT_SAMPLE_MS) return;
  lastTiltSampleMs = now;
  bool tilted = digitalRead(TILT_PIN) != tiltUprightLevel;

  if (!rolledOver) {
    // Integrator: +1 step per tilted sample, -2 per upright sample -> rattling while driving
    // (short, mostly-upright contacts) never adds up; a robot on its side/back is tilted 100%.
    tiltScore += tilted ? TILT_SAMPLE_MS : -2 * TILT_SAMPLE_MS;
    if (tiltScore < 0) tiltScore = 0;
    if (tiltScore >= TILT_CONFIRM_MS) onRolledOver();
    if (uprightEvtRepeats && now - lastRolloverEvtMs >= 300) {
      uprightEvtRepeats = 0;
      sendEventAlways("ROLLOVER", 0);
    }
    return;
  }

  if (tilted) uprightSinceMs = now;                   // any tilt restarts the upright timer
  else if (now - uprightSinceMs >= UPRIGHT_CONFIRM_MS) { onUpright(); return; }
  if (now - lastRolloverEvtMs >= ROLLOVER_REPEAT_MS) {
    lastRolloverEvtMs = now;
    sendEventAlways("ROLLOVER", 1);                   // keep the ESP32 in sync
  }
}

void printTilt() {
  int level = digitalRead(TILT_PIN);
  Serial.print(F("Tilt D")); Serial.print(TILT_PIN); Serial.print(F(" = ")); Serial.print(level == HIGH ? F("HIGH") : F("LOW"));
  Serial.print(F(" (upright = ")); Serial.print(tiltUprightLevel == HIGH ? F("HIGH") : F("LOW"));
  Serial.print(F(")  -> ")); Serial.println(rolledOver ? F("ROLLED OVER") : (level == tiltUprightLevel ? F("upright") : F("tilted")));
}

// ----------------------------------------------------------------------- per-loop work
void updateRamp(uint32_t now) {
  if (!rampLen || mv.phase != PH_DRIVING || now - lastRampMs < RAMP_STEP_MS) return;
  uint32_t t = now - mv.segStart;
  if (t >= rampLen) {
    driveAction(mv.action, mv.speed);
    rampLen = 0;
  } else {
    uint8_t pwm = RAMP_START_PWM + (uint8_t)((uint32_t)(mv.speed - RAMP_START_PWM) * t / rampLen);
    driveAction(mv.action, pwm);
    lastRampMs = now;
  }
}

void updateTimedMove(uint32_t now) {
  // 1) watchdog: stop once the motors ran for the requested time
  if (mv.phase == PH_DRIVING && motorTime(now) >= mv.duration) { finishMove("OK"); return; }
  if (mv.action != ACT_FWD) return;

  // 2) collision avoidance (only forward: the sensor looks forward)
  if (now - lastPingMs < US_FAST_PERIOD_MS) {
    if (mv.phase == PH_PAUSED && mv.buzzing) buzzerUpdate(now);
    return;
  }
  int med = pingFiltered();
  int prev = prevMed;
  trackApproach(med);
  sonarPrint(lastDistanceCm, med);

  if (mv.phase == PH_DRIVING) {
    if (consistentlyClose()) {
      if (smoothCount >= STATIC_TRACK_PINGS) stopAtStatic(med);     // approached gradually: wall/stand
      else                                   pauseForObstacle(now, med);   // appeared suddenly: person
    }
    return;
  }

  // PH_PAUSED
  uint32_t waited = now - mv.pauseStart;
  if (isClear(med)) {
    mv.clearCount++;
    mv.stableCount = 0;
  } else {
    mv.clearCount = 0;
    bool stable = prev > 0 && med > 0 && abs(med - prev) <= STATIC_STABLE_CM;
    mv.stableCount = stable ? (mv.stableCount < 255 ? mv.stableCount + 1 : 255) : 0;
    bool changed = abs(med - mv.pauseCm) > STATIC_CHANGED_CM;
    // Something that doesn't move: present since the start, or left behind when the
    // person walked away (e.g. a wall) -> stop quietly instead of beeping for 30 s
    if (mv.stableCount >= STATIC_STABLE_PINGS && (mv.startedBlocked || changed)) {
      buzzerOff();
      stopAtStatic(med);
      return;
    }
  }
  if (mv.clearCount >= CLEAR_CONFIRM) {                       // the way is clear again
    buzzerOff();
    mv.buzzing = false;
    mv.startedBlocked = false;
    Serial.println(F("Way clear -> continuing"));
    sendEvent("RESUMED", 0, false);
    smoothCount = 0;
    rawCount = 0;
    beginDriving(millis());
    return;
  }
  if (waited >= BLOCKED_GIVE_UP_MS) {                         // give up
    Serial.println(F("Still blocked -> move cancelled"));
    finishMove("OBSTACLE");
    return;
  }
  // only beep for a person (not while still deciding whether it is a wall at the start)
  if (waited >= WAIT_BEFORE_BUZZ_MS) {
    if (!mv.buzzing) { mv.buzzing = true; beepOn = false; beepToggleMs = 0; sendEvent("BUZZER", 0, false); }
    buzzerUpdate(now);
  }
}

void updateApproach(uint32_t now) {
  if (motorTime(now) >= mv.duration) { finishMove("TIMEOUT"); return; }
  if (now - lastPingMs < US_FAST_PERIOD_MS) return;
  int med = pingFiltered();
  sonarPrint(lastDistanceCm, med);
  approachStep(med);
}

// --------------------------------------------------------------------------- main
void setup() {
  Serial.begin(USB_BAUD);
  espSerial.begin(ESP_BAUD);
  pinMode(US_TRIG_PIN, OUTPUT);
  pinMode(US_ECHO_PIN, INPUT);
  digitalWrite(US_TRIG_PIN, LOW);
  pinMode(BUZZER_PIN, OUTPUT);
  buzzerOff();
  mv.active = false;
  tiltInit();

  Wire.begin();
  Wire.setClock(400000);
  if (pcaInit()) { Serial.print(F("PCA9685 at 0x")); Serial.println(pcaAddr, HEX); }
  else           { Serial.println(F("!! PCA9685 not found — check the shield / I2C")); }

  Serial.println(F("ThreeCore Arduino ready. Type HELP (Serial Monitor at 115200 baud)."));
  espSerial.print(F("BOOT\n"));                  // lets the ESP32 notice a reset
}

void loop() {
  readPort(espSerial, espLine, espLen, espOverflow, SRC_ESP);
  readPort(Serial, usbLine, usbLen, usbOverflow, SRC_USB);
  // Serial Monitor set to "No line ending": run the command once typing stopped
  if (usbLen && millis() - usbLastCharMs > 150) endLine(usbLine, usbLen, usbOverflow, SRC_USB);

  uint32_t now = millis();
  updateTilt(now);
  updateAlarm(now);
  if (mv.active) {
    updateRamp(now);
    if (mv.action == ACT_APPROACH) updateApproach(now);
    else                           updateTimedMove(now);
  }
  if (!mv.active || (mv.action != ACT_FWD && mv.action != ACT_APPROACH)) {
    if (now - lastPingMs >= US_IDLE_PERIOD_MS) pingFiltered();   // keep DIST fresh
  }

  if (braking && (int32_t)(millis() - brakeUntil) >= 0) coastAll();
}
