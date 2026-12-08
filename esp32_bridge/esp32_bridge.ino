/*
 * ThreeCore — Tier 2: ESP32 Wi-Fi bridge
 * ---------------------------------------------------------------------------------
 *  Wi-Fi client on the 2.4 GHz hotspot + mDNS (http://threecore.local)
 *  HTTP API for the laptop (Contract 2):
 *    POST /move   {"action":"FWD","speed":160,"duration_ms":1500}
 *                 -> waits for the Arduino ACK, then
 *                 200 {"status":"OK"|"OBSTACLE"|"ERR","executed":"FWD","obstacle_detected":false,"elapsed_ms":1500}
 *    POST /stop   -> 200 {"status":"OK","executed":"STOP","obstacle_detected":false}   (always, immediately)
 *    GET  /status -> 200 {...diagnostics...}
 *  Ultrasonic extensions:
 *    POST /approach {"target_cm":15,"speed":120,"max_ms":8000}   (all optional, these are the defaults)
 *                 drive forward/back until the object ahead is exactly target_cm away, then
 *                 200 {"status":"OK"|"TIMEOUT"|"ERR","executed":"APPROACH","obstacle_detected":false,
 *                      "elapsed_ms":2300,"distance_cm":15,"target_cm":15}
 *                 TIMEOUT = max_ms used up first (distance_cm -1 = nothing seen ahead)
 *    GET  /distance -> 200 {"status":"OK","distance_cm":42}       (-1 = nothing within ~2 m)
 *
 *  Roll-over (tilt switch on the Arduino): GET /status -> "rolled_over": true while the robot is
 *  tipped over (the laptop polls it). Moves end / are refused with
 *  {"status":"ROLLOVER", ..., "detail":"rolled_over"}.
 *
 *  FWD ending in "status":"OBSTACLE" carries "detail":"wall" (stopped quietly at a wall/stand)
 *  or "detail":"blocked" (a person/object stayed in the way for 30 s).
 *
 *  Collision avoidance: if a FWD move has to wait for an obstacle (up to 30 s, the Arduino
 *  beeps after 5 s), this bridge sends the HTTP headers early and then one space per second
 *  until the final JSON, so the laptop's HTTP read timeout never fires while the robot waits.
 *  JSON parsers ignore the leading spaces; the body ends when the connection closes.
 *  UART to the Arduino Uno (Contract 3): "CMD:<ACTION>,<SPEED>,<DURATION_MS>\n", replies "ACK:...\n"
 *
 *  Why not the built-in WebServer library: its request handler blocks until it returns,
 *  so while /move waits for the Arduino (up to 10 s) a /stop request could not be served.
 *  This sketch uses a small non-blocking HTTP server on WiFiServer instead: several
 *  connections are handled at once and STOP always gets through. No extra libraries.
 *
 *  Board: any ESP32 DevKit (Arduino-ESP32 core 2.x or 3.x).
 *  Wi-Fi credentials: copy secrets.example.h to secrets.h and fill it in (secrets.h is git-ignored).
 */

#include <WiFi.h>
#include <ESPmDNS.h>

#if __has_include("secrets.h")
#include "secrets.h"
#else
#error "Copy secrets.example.h to secrets.h (same folder) and put your hotspot name and password in it."
#endif

// =============================== CONFIGURATION ===================================
#define HOSTNAME          "threecore"   // -> http://threecore.local
#define HTTP_PORT         80

#define ARDUINO_RX_PIN    16            // ESP32 RX2  <- divider <- Arduino TX (A3)
#define ARDUINO_TX_PIN    17            // ESP32 TX2  -> Arduino RX (A2)
#define ARDUINO_BAUD      9600
#define USB_BAUD          115200

#define LED_PIN           2             // on-board LED (on = Wi-Fi connected); -1 to disable

#define DEFAULT_SPEED     160
#define MIN_DURATION_MS   100
#define MAX_DURATION_MS   10000
#define ACK_MARGIN_MS     2000          // extra time to wait for the Arduino after duration_ms
#define MAX_CLIENTS       4
#define REQ_BUF_SIZE      1024
#define REQ_TIMEOUT_MS    3000          // a request must arrive completely within this time
#define BLOCKED_GIVE_UP_MS 30000        // must match the Arduino: max wait for an obstacle
#define KEEPALIVE_MS      1000          // space sent to the laptop while the robot waits
#define DIST_TIMEOUT_MS   600           // GET /distance: max wait for the Arduino's reply
#define APPROACH_DEFAULT_TARGET_CM 15
#define APPROACH_DEFAULT_SPEED     120
#define APPROACH_DEFAULT_MAX_MS    8000
#define SERIAL_LINE_MAX          48
// ===========================================================================================

HardwareSerial ArduinoSerial(2);
WiFiServer server(HTTP_PORT);

enum SlotState : uint8_t { SLOT_FREE, SLOT_READING, SLOT_WAIT_ACK, SLOT_WAIT_DIST };

struct Slot {
  WiFiClient client;
  SlotState  state = SLOT_FREE;
  char       buf[REQ_BUF_SIZE + 1];
  size_t     len = 0;
  uint32_t   since = 0;
  char       action[10] = "";
  uint32_t   deadline = 0;
  uint32_t   duration = 0;              // requested move time (for deadline extensions)
  int        target = -1;               // APPROACH target_cm
  bool       streaming = false;         // headers already sent (robot waiting for an obstacle)
  bool       wall = false;              // Arduino reported EVT:WALL for this move
  uint32_t   lastKeepalive = 0;
};

Slot slots[MAX_CLIENTS];
int pendingSlot = -1;                  // slot whose /move waits for an ACK

char ardLine[SERIAL_LINE_MAX + 1]; size_t ardLen = 0;
char usbLine[SERIAL_LINE_MAX + 1]; size_t usbLen = 0;

// diagnostics for GET /status
uint32_t lastArduinoMs = 0;
char     lastAck[SERIAL_LINE_MAX + 1] = "";
uint32_t moveCount = 0, obstacleCount = 0, errorCount = 0, arduinoResets = 0;
bool     robotBlocked = false, robotBuzzing = false;
uint32_t pauseCount = 0, wallCount = 0;           // diagnostics: how often FWD paused / stopped at a wall
bool     robotRolledOver = false;                 // from the Arduino's tilt switch (EVT:ROLLOVER)
uint32_t rolloverCount = 0;
int      lastPauseCm = -1;
int      lastDistanceCm = -1;
uint32_t lastDistanceMs = 0;
bool     wifiWasConnected = false;
uint32_t lastWifiAttempt = 0;

// ------------------------------------------------------------------------- HTTP output
const char *reasonPhrase(int code) {
  switch (code) {
    case 200: return "OK";
    case 400: return "Bad Request";
    case 404: return "Not Found";
    case 405: return "Method Not Allowed";
    case 409: return "Conflict";
    case 413: return "Payload Too Large";
    case 502: return "Bad Gateway";
    case 503: return "Service Unavailable";
    case 504: return "Gateway Timeout";
    default:  return "Error";
  }
}

void closeSlot(Slot &s) {
  s.client.stop();
  s.state = SLOT_FREE;
  s.len = 0;
  s.streaming = false;
}

// Headers now, body later (used while the robot waits for an obstacle to go away)
void startStreaming(Slot &s) {
  if (s.streaming) return;
  const char *head = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n"
                     "Cache-Control: no-store\r\nConnection: close\r\n\r\n";
  s.client.write((const uint8_t *)head, strlen(head));
  s.streaming = true;
  s.lastKeepalive = millis();
}

void sendJson(Slot &s, int code, const char *json) {
  if (s.streaming) {                                 // status line already sent: body only
    if (s.client.connected()) { s.client.write((const uint8_t *)json, strlen(json)); s.client.flush(); }
    closeSlot(s);
    return;
  }
  if (s.client.connected()) {
    char head[160];
    int n = snprintf(head, sizeof(head),
                     "HTTP/1.1 %d %s\r\nContent-Type: application/json\r\nContent-Length: %u\r\n"
                     "Cache-Control: no-store\r\nConnection: close\r\n\r\n",
                     code, reasonPhrase(code), (unsigned)strlen(json));
    s.client.write((const uint8_t *)head, n);
    s.client.write((const uint8_t *)json, strlen(json));
    s.client.flush();
  }
  closeSlot(s);
}

void sendMoveResultCm(Slot &s, int code, const char *status, const char *executed, bool obstacle,
                      long elapsed, const char *detail, bool withCm, long cm) {
  char json[240];
  int n = snprintf(json, sizeof(json), "{\"status\":\"%s\",\"executed\":\"%s\",\"obstacle_detected\":%s",
                   status, executed, obstacle ? "true" : "false");
  if (elapsed >= 0) n += snprintf(json + n, sizeof(json) - n, ",\"elapsed_ms\":%ld", elapsed);
  if (withCm)       n += snprintf(json + n, sizeof(json) - n, ",\"distance_cm\":%ld,\"target_cm\":%d", cm, s.target);
  if (detail)       n += snprintf(json + n, sizeof(json) - n, ",\"detail\":\"%s\"", detail);
  snprintf(json + n, sizeof(json) - n, "}");
  sendJson(s, code, json);
}

void sendMoveResult(Slot &s, int code, const char *status, const char *executed, bool obstacle,
                    long elapsed, const char *detail) {
  sendMoveResultCm(s, code, status, executed, obstacle, elapsed, detail, false, -1);
}

// ---------------------------------------------------------------------- tiny JSON reader
// Finds "key": and returns a pointer to the first character of its value (or NULL).
const char *jsonValue(const char *body, const char *key) {
  char pattern[24];
  snprintf(pattern, sizeof(pattern), "\"%s\"", key);
  const char *p = strstr(body, pattern);
  if (!p) return NULL;
  p += strlen(pattern);
  while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') p++;
  if (*p != ':') return NULL;
  p++;
  while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') p++;
  return p;
}

bool jsonString(const char *body, const char *key, char *out, size_t outSize) {
  const char *p = jsonValue(body, key);
  if (!p || *p != '"') return false;
  p++;
  size_t i = 0;
  while (*p && *p != '"' && i + 1 < outSize) out[i++] = *p++;
  out[i] = '\0';
  return *p == '"';
}

bool jsonLong(const char *body, const char *key, long &out) {
  const char *p = jsonValue(body, key);
  if (!p) return false;
  char *end;
  out = strtol(p, &end, 10);
  return end != p;
}

bool validAction(const char *a) {
  static const char *const names[] = {"FWD", "BACK", "LEFT", "RIGHT", "ROT_L", "ROT_R", "STOP"};
  for (const char *n : names) if (strcmp(a, n) == 0) return true;
  return false;
}

// --------------------------------------------------------------------------- Arduino I/O
void sendToArduino(const char *action, long speed, long duration) {
  char cmd[SERIAL_LINE_MAX];
  snprintf(cmd, sizeof(cmd), "CMD:%s,%ld,%ld\n", action, speed, duration);
  ArduinoSerial.print(cmd);
  if (strcmp(action, "DIST") != 0) { Serial.print("-> Arduino "); Serial.print(cmd); }
}

void sendApproachToArduino(long speed, long maxMs, long target) {
  char cmd[SERIAL_LINE_MAX];
  snprintf(cmd, sizeof(cmd), "CMD:APPROACH,%ld,%ld,%ld\n", speed, maxMs, target);
  ArduinoSerial.print(cmd);
  Serial.print("-> Arduino "); Serial.print(cmd);
}

void answerDistance(int cm) {
  char json[64];
  snprintf(json, sizeof(json), "{\"status\":\"OK\",\"distance_cm\":%d}", cm);
  for (int i = 0; i < MAX_CLIENTS; i++) {
    if (slots[i].state == SLOT_WAIT_DIST) sendJson(slots[i], 200, json);
  }
}

void handleEvent(char *evt) {
  uint32_t now = millis();
  if (strncmp(evt, "ROLLOVER,", 9) == 0) {
    bool rolled = evt[9] == '1';
    if (rolled && !robotRolledOver) { rolloverCount++; Serial.println("!! Robot ROLLED OVER"); }
    if (!rolled && robotRolledOver) Serial.println("Robot back on its wheels");
    robotRolledOver = rolled;
    return;
  }
  bool paused = strncmp(evt, "PAUSED", 6) == 0;
  if (strncmp(evt, "WALL", 4) == 0) { wallCount++; if (pendingSlot >= 0) slots[pendingSlot].wall = true; return; }
  if (paused) { pauseCount++; const char *c = strchr(evt, ','); lastPauseCm = c ? (int)strtol(c + 1, NULL, 10) : -1; }
  if (paused)                              { robotBlocked = true; robotBuzzing = false; }
  else if (strcmp(evt, "BUZZER") == 0)     { robotBuzzing = true; }
  else if (strcmp(evt, "RESUMED") == 0)    { robotBlocked = false; robotBuzzing = false; }
  if (pendingSlot < 0) return;
  Slot &s = slots[pendingSlot];
  if (paused) {
    startStreaming(s);                                      // keep the laptop waiting
    s.deadline = now + s.duration + BLOCKED_GIVE_UP_MS + ACK_MARGIN_MS;
  } else if (strcmp(evt, "RESUMED") == 0) {
    s.deadline = now + s.duration + ACK_MARGIN_MS;          // remaining motor time <= duration
  }                                                         // BUZZER: keep the long deadline
}

void handleArduinoLine(char *line) {
  lastArduinoMs = millis();
  if (strncmp(line, "DIST:", 5) == 0) {                     // reply to CMD:DIST
    lastDistanceCm = (int)strtol(line + 5, NULL, 10);
    lastDistanceMs = millis();
    answerDistance(lastDistanceCm);
    return;
  }
  Serial.print("<- Arduino "); Serial.println(line);
  if (strncmp(line, "EVT:", 4) == 0) { handleEvent(line + 4); return; }

  if (strcmp(line, "BOOT") == 0) {                   // Arduino was reset (e.g. brownout)
    arduinoResets++;
    robotRolledOver = false;                         // it re-learns "upright" at power-up
    if (pendingSlot >= 0) {
      Slot &s = slots[pendingSlot];
      pendingSlot = -1;
      errorCount++;
      sendMoveResult(s, 502, "ERR", s.action, false, -1, "arduino_reset");
    }
    return;
  }
  if (strncmp(line, "ACK:", 4) != 0) return;         // debug output from the Arduino
  strncpy(lastAck, line, SERIAL_LINE_MAX);

  // ACK:<STATUS>[,<elapsed_ms>[,<distance_cm>]]
  char *status = line + 4;
  long elapsed = -1, cm = -1;
  bool hasCm = false;
  char *comma = strchr(status, ',');
  if (comma) {
    *comma = '\0';
    char *end;
    elapsed = strtol(comma + 1, &end, 10);
    if (*end == ',') { cm = strtol(end + 1, NULL, 10); hasCm = true; }
  }
  robotBlocked = false;
  robotBuzzing = false;
  if (hasCm) { lastDistanceCm = (int)cm; lastDistanceMs = millis(); }

  if (pendingSlot < 0) return;                       // e.g. reply to a STOP while idle
  Slot &s = slots[pendingSlot];
  pendingSlot = -1;

  if (strcmp(status, "ROLLOVER") == 0) {             // tipped over: move ended or refused
    if (!robotRolledOver) { rolloverCount++; Serial.println("!! Robot ROLLED OVER"); }
    robotRolledOver = true;
    if (strcmp(s.action, "APPROACH") == 0) sendMoveResultCm(s, 200, "ROLLOVER", "APPROACH", false, elapsed, "rolled_over", true, cm);
    else                                   sendMoveResult(s, 200, "ROLLOVER", s.action, false, elapsed, "rolled_over");
    return;
  }

  if (strcmp(s.action, "APPROACH") == 0) {           // OK / TIMEOUT / ERR (+ distance)
    if (strcmp(status, "OK") == 0 || strcmp(status, "TIMEOUT") == 0) {
      sendMoveResultCm(s, 200, status, "APPROACH", false, elapsed, NULL, true, cm);
    } else {
      errorCount++;
      sendMoveResultCm(s, 200, "ERR", "APPROACH", false, -1, "arduino_rejected", true, -1);
    }
    return;
  }

  if (strcmp(status, "OK") == 0) {
    sendMoveResult(s, 200, "OK", s.action, false, elapsed, NULL);
  } else if (strcmp(status, "OBSTACLE") == 0) {
    obstacleCount++;
    // detail: "wall" = stopped quietly at a wall/stand, "blocked" = gave up waiting for a person
    sendMoveResult(s, 200, "OBSTACLE", s.action, true, elapsed, s.wall ? "wall" : "blocked");
  } else {
    errorCount++;
    sendMoveResult(s, 200, "ERR", s.action, false, -1, "arduino_rejected");
  }
}

void readArduino() {
  while (ArduinoSerial.available()) {
    char c = (char)ArduinoSerial.read();
    if (c == '\n') {
      ardLine[ardLen] = '\0';
      while (ardLen && (ardLine[ardLen - 1] == '\r' || ardLine[ardLen - 1] == ' ')) ardLine[--ardLen] = '\0';
      if (ardLen) handleArduinoLine(ardLine);
      ardLen = 0;
    } else if (ardLen < SERIAL_LINE_MAX) {
      ardLine[ardLen++] = c;
    }
  }
}

// USB Serial Monitor: lines starting with "CMD:" are forwarded to the Arduino (bench testing).
void readUsb() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      usbLine[usbLen] = '\0';
      if (usbLen >= 4 && strncmp(usbLine, "CMD:", 4) == 0) {
        ArduinoSerial.print(usbLine); ArduinoSerial.print('\n');
        Serial.print("-> Arduino (manual) "); Serial.println(usbLine);
      } else if (usbLen) {
        Serial.println("Type e.g. CMD:FWD,160,1000 to send a command to the Arduino.");
      }
      usbLen = 0;
    } else if (usbLen < SERIAL_LINE_MAX) {
      usbLine[usbLen++] = c;
    }
  }
}

// ------------------------------------------------------------------------------ routes
void routeMove(int idx, const char *body) {
  Slot &s = slots[idx];
  char action[8];
  long speed = DEFAULT_SPEED, duration = 0;

  if (!jsonString(body, "action", action, sizeof(action)) || !validAction(action)) {
    sendMoveResult(s, 400, "ERR", "", false, -1, "invalid_action"); return;
  }
  if (strcmp(action, "STOP") == 0) {                 // STOP through /move: same as /stop
    sendToArduino("STOP", 0, 0);
    sendMoveResult(s, 200, "OK", "STOP", false, 0, NULL); return;
  }
  if (jsonValue(body, "speed") && !jsonLong(body, "speed", speed)) {
    sendMoveResult(s, 400, "ERR", action, false, -1, "invalid_speed"); return;
  }
  if (!jsonLong(body, "duration_ms", duration)) {
    sendMoveResult(s, 400, "ERR", action, false, -1, "missing_duration_ms"); return;
  }
  if (speed < 0 || speed > 255 || duration < MIN_DURATION_MS || duration > MAX_DURATION_MS) {
    sendMoveResult(s, 400, "ERR", action, false, -1, "out_of_range"); return;
  }
  if (pendingSlot >= 0) {
    sendMoveResult(s, 409, "ERR", action, false, -1, "busy"); return;
  }

  strncpy(s.action, action, sizeof(s.action));
  s.state = SLOT_WAIT_ACK;
  s.duration = (uint32_t)duration;
  s.target = -1;
  s.wall = false;
  s.deadline = millis() + (uint32_t)duration + ACK_MARGIN_MS;
  pendingSlot = idx;
  moveCount++;
  sendToArduino(action, speed, duration);
}

void routeApproach(int idx, const char *body) {
  Slot &s = slots[idx];
  long target = APPROACH_DEFAULT_TARGET_CM, speed = APPROACH_DEFAULT_SPEED, maxMs = APPROACH_DEFAULT_MAX_MS;
  if ((jsonValue(body, "target_cm") && !jsonLong(body, "target_cm", target)) ||
      (jsonValue(body, "speed") && !jsonLong(body, "speed", speed)) ||
      (jsonValue(body, "max_ms") && !jsonLong(body, "max_ms", maxMs))) {
    sendMoveResult(s, 400, "ERR", "APPROACH", false, -1, "invalid_number"); return;
  }
  if (target < 5 || target > 200 || speed < 0 || speed > 255 || maxMs < MIN_DURATION_MS || maxMs > MAX_DURATION_MS) {
    sendMoveResult(s, 400, "ERR", "APPROACH", false, -1, "out_of_range"); return;
  }
  if (pendingSlot >= 0) {
    sendMoveResult(s, 409, "ERR", "APPROACH", false, -1, "busy"); return;
  }
  strncpy(s.action, "APPROACH", sizeof(s.action));
  s.state = SLOT_WAIT_ACK;
  s.duration = (uint32_t)maxMs;
  s.target = (int)target;
  s.deadline = millis() + (uint32_t)maxMs + ACK_MARGIN_MS;
  pendingSlot = idx;
  moveCount++;
  sendApproachToArduino(speed, maxMs, target);
}

void routeDistance(int idx) {
  Slot &s = slots[idx];
  bool alreadyAsked = false;
  for (int i = 0; i < MAX_CLIENTS; i++) if (slots[i].state == SLOT_WAIT_DIST) alreadyAsked = true;
  s.state = SLOT_WAIT_DIST;
  s.deadline = millis() + DIST_TIMEOUT_MS;
  if (!alreadyAsked) sendToArduino("DIST", 0, 0);    // one question answers every waiting client
}

void routeStop(int idx) {
  sendToArduino("STOP", 0, 0);                       // a running /move gets its ACK from the Arduino
  sendMoveResult(slots[idx], 200, "OK", "STOP", false, 0, NULL);
}

void routeStatus(int idx) {
  char json[760];
  uint32_t now = millis();
  snprintf(json, sizeof(json),
           "{\"status\":\"OK\",\"hostname\":\"%s.local\",\"ip\":\"%s\",\"rssi\":%d,\"uptime_ms\":%lu,"
           "\"busy\":%s,\"rolled_over\":%s,\"rollovers\":%lu,"
           "\"blocked\":%s,\"buzzer\":%s,\"pauses\":%lu,\"last_pause_cm\":%d,\"walls\":%lu,"
           "\"last_distance_cm\":%d,\"last_distance_age_ms\":%ld,"
           "\"arduino_last_seen_ms\":%ld,\"last_ack\":\"%s\",\"moves\":%lu,"
           "\"obstacles\":%lu,\"errors\":%lu,\"arduino_resets\":%lu}",
           HOSTNAME, WiFi.localIP().toString().c_str(), WiFi.RSSI(), (unsigned long)now,
           pendingSlot >= 0 ? "true" : "false", robotRolledOver ? "true" : "false", (unsigned long)rolloverCount,
           robotBlocked ? "true" : "false", robotBuzzing ? "true" : "false",
           (unsigned long)pauseCount, lastPauseCm, (unsigned long)wallCount,
           lastDistanceCm, lastDistanceMs ? (long)(now - lastDistanceMs) : -1L,
           lastArduinoMs ? (long)(now - lastArduinoMs) : -1L, lastAck,
           (unsigned long)moveCount, (unsigned long)obstacleCount, (unsigned long)errorCount,
           (unsigned long)arduinoResets);
  sendJson(slots[idx], 200, json);
}

void handleRequest(int idx, char *headerEnd) {
  Slot &s = slots[idx];
  char *body = headerEnd + 4;

  // Request line: METHOD SP PATH SP HTTP/1.1
  char method[8] = "", path[48] = "";
  if (sscanf(s.buf, "%7s %47s", method, path) != 2) { sendJson(s, 400, "{\"status\":\"ERR\",\"detail\":\"bad_request\"}"); return; }
  char *q = strchr(path, '?');
  if (q) *q = '\0';
  Serial.print("HTTP "); Serial.print(method); Serial.print(' '); Serial.println(path);

  bool post = strcmp(method, "POST") == 0, get = strcmp(method, "GET") == 0;
  if (strcmp(path, "/move") == 0)        { if (post) routeMove(idx, body); else sendJson(s, 405, "{\"status\":\"ERR\",\"detail\":\"use_POST\"}"); }
  else if (strcmp(path, "/stop") == 0)   { if (post || get) routeStop(idx); else sendJson(s, 405, "{\"status\":\"ERR\"}"); }
  else if (strcmp(path, "/status") == 0) { routeStatus(idx); }
  else if (strcmp(path, "/approach") == 0) { if (post) routeApproach(idx, body); else sendJson(s, 405, "{\"status\":\"ERR\",\"detail\":\"use_POST\"}"); }
  else if (strcmp(path, "/distance") == 0) { if (get) routeDistance(idx); else sendJson(s, 405, "{\"status\":\"ERR\",\"detail\":\"use_GET\"}"); }
  else if (strcmp(path, "/") == 0)       { sendJson(s, 200, "{\"status\":\"OK\",\"endpoints\":[\"POST /move\",\"POST /stop\",\"GET /status\",\"POST /approach\",\"GET /distance\"]}"); }
  else                                   { sendJson(s, 404, "{\"status\":\"ERR\",\"detail\":\"not_found\"}"); }
}

// Case-insensitive search for "Content-Length:" inside the header block.
long contentLength(const char *headers, const char *headerEnd) {
  const char *needle = "content-length:";
  size_t nlen = strlen(needle);
  for (const char *p = headers; p + nlen <= headerEnd; p++) {
    if (strncasecmp(p, needle, nlen) == 0) return strtol(p + nlen, NULL, 10);
  }
  return 0;
}

void serviceSlot(int idx) {
  Slot &s = slots[idx];
  if (s.state == SLOT_READING) {
    while (s.client.available() && s.len < REQ_BUF_SIZE) {
      int n = s.client.read((uint8_t *)s.buf + s.len, REQ_BUF_SIZE - s.len);
      if (n <= 0) break;
      s.len += n;
    }
    s.buf[s.len] = '\0';
    char *headerEnd = strstr(s.buf, "\r\n\r\n");
    if (headerEnd) {
      long need = contentLength(s.buf, headerEnd);
      size_t have = s.len - (headerEnd + 4 - s.buf);
      if (need < 0 || headerEnd + 4 - s.buf + need > REQ_BUF_SIZE) { sendJson(s, 413, "{\"status\":\"ERR\",\"detail\":\"too_large\"}"); return; }
      if ((long)have >= need) { headerEnd[4 + need] = '\0'; handleRequest(idx, headerEnd); return; }
    } else if (s.len >= REQ_BUF_SIZE) {
      sendJson(s, 413, "{\"status\":\"ERR\",\"detail\":\"too_large\"}"); return;
    }
    if (millis() - s.since > REQ_TIMEOUT_MS || !s.client.connected()) closeSlot(s);
  } else if (s.state == SLOT_WAIT_DIST) {
    if ((int32_t)(millis() - s.deadline) >= 0) sendJson(s, 504, "{\"status\":\"ERR\",\"detail\":\"arduino_timeout\"}");
    else if (!s.client.connected()) closeSlot(s);
  } else if (s.state == SLOT_WAIT_ACK) {
    if (s.streaming && s.client.connected() && millis() - s.lastKeepalive >= KEEPALIVE_MS) {
      s.client.write((const uint8_t *)" ", 1);       // keeps the laptop's read timeout from firing
      s.lastKeepalive = millis();
    }
    if ((int32_t)(millis() - s.deadline) >= 0) {     // Arduino never answered
      Serial.println("!! No ACK from Arduino -> STOP");
      sendToArduino("STOP", 0, 0);
      pendingSlot = -1;
      errorCount++;
      sendMoveResult(s, 504, "ERR", s.action, false, -1, "arduino_timeout");
    } else if (!s.client.connected()) {               // laptop gave up: don't drive unsupervised
      Serial.println("!! Laptop disconnected during a move -> STOP");
      sendToArduino("STOP", 0, 0);
      pendingSlot = -1;
      closeSlot(s);
    }
  }
}

void acceptClients() {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  WiFiClient c = server.accept();
#else
  WiFiClient c = server.available();
#endif
  if (!c) return;
  c.setNoDelay(true);
  for (int i = 0; i < MAX_CLIENTS; i++) {
    if (slots[i].state == SLOT_FREE) {
      slots[i].client = c;
      slots[i].state = SLOT_READING;
      slots[i].len = 0;
      slots[i].since = millis();
      slots[i].streaming = false;
      return;
    }
  }
  const char *busy = "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
  c.write((const uint8_t *)busy, strlen(busy));
  c.stop();
}

// --------------------------------------------------------------------------------- Wi-Fi
void startMdns() {
  MDNS.end();
  if (MDNS.begin(HOSTNAME)) {
    MDNS.addService("http", "tcp", HTTP_PORT);
    Serial.printf("mDNS: http://%s.local\n", HOSTNAME);
  } else {
    Serial.println("!! mDNS failed (use the IP address instead)");
  }
}

void maintainWifi() {
  bool connected = WiFi.status() == WL_CONNECTED;
  if (connected && !wifiWasConnected) {
    Serial.printf("Wi-Fi connected: %s  IP %s  RSSI %d dBm\n", WIFI_SSID, WiFi.localIP().toString().c_str(), WiFi.RSSI());
    startMdns();
    server.begin();
  } else if (!connected && wifiWasConnected) {
    Serial.println("!! Wi-Fi lost, reconnecting...");
  }
  if (!connected && millis() - lastWifiAttempt > 10000) {
    lastWifiAttempt = millis();
    WiFi.disconnect();
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  }
  wifiWasConnected = connected;
  if (LED_PIN >= 0) digitalWrite(LED_PIN, connected ? HIGH : LOW);
}

// ---------------------------------------------------------------------------------- main
void setup() {
  Serial.begin(USB_BAUD);
  ArduinoSerial.begin(ARDUINO_BAUD, SERIAL_8N1, ARDUINO_RX_PIN, ARDUINO_TX_PIN);
  if (LED_PIN >= 0) pinMode(LED_PIN, OUTPUT);
  delay(200);
  Serial.println("\nThreeCore ESP32 bridge");

  WiFi.mode(WIFI_STA);
  WiFi.setHostname(HOSTNAME);
  WiFi.setSleep(false);              // lower latency for every command
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  lastWifiAttempt = millis();
  Serial.printf("Connecting to %s ...\n", WIFI_SSID);
}

void loop() {
  maintainWifi();
  readArduino();
  readUsb();
  if (WiFi.status() == WL_CONNECTED) acceptClients();
  for (int i = 0; i < MAX_CLIENTS; i++) {
    if (slots[i].state != SLOT_FREE) serviceSlot(i);
  }
  delay(1);
}
