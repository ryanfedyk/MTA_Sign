// Glow -- a programmable 64x32 LED sign (Adafruit Matrix Portal S3).
//
// Everything the sign shows is a small Lua program sent from the cloud: clocks,
// weather, drawings, photos, effects, games. The phone app (Glow) picks what
// plays; new kinds of things never need a firmware update.
//
// How it's organised:
//   - Network task (core 0): checks in with the cloud every few seconds
//     (/glow/sign), downloads a program when it changes (/glow/program), and
//     checks for firmware updates every 10 minutes.
//   - Controller task (core 0): while someone has the game controller open in
//     the app, waits for button presses from the phone (/glow/input).
//   - loop() (core 1): runs the program ~30 times a second and shows the result.
//   - The program engine itself is glow_runtime.cpp (also used by the desktop
//     simulator in tools/glowsim, so previews match the sign).
//
// The board's two buttons act like the controller's A and B buttons. The
// accelerometer is available to programs as tilt().
//
// Firmware updates install themselves from the "glow-fw" release on GitHub
// (separate from the MTA sign's releases). If a new build crashes before it has
// run a program for a minute, the board rolls back to the previous one.
//
// Before the first flash: copy secrets.example.h to secrets.h and fill in Wi-Fi.
// Board: "Adafruit MatrixPortal ESP32-S3".

#include <ArduinoJson.h>
#include <ESP32-HUB75-MatrixPanel-I2S-DMA.h>
#include <HTTPClient.h>
#include <HTTPUpdate.h>
#include <Preferences.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <Wire.h>
#include <esp_ota_ops.h>
#include <mbedtls/base64.h>
#include <time.h>

#include "builtin_programs.h"
#include "glow_runtime.h"
#include "secrets.h"

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
static const char* BASE_URL = "https://us-central1-mta-transit-matrix.cloudfunctions.net/glow";

#ifndef FW_VERSION
#define FW_VERSION 0
#endif
static const char* FW_VERSION_URL = "https://github.com/ryanfedyk/MTA_Sign/releases/download/glow-fw/version.txt";
static const char* FW_BIN_URL = "https://github.com/ryanfedyk/MTA_Sign/releases/download/glow-fw/glow.bin";
static const uint32_t FW_CHECK_EVERY_MS = 10UL * 60 * 1000;
static const uint32_t FW_FIRST_CHECK_MS = 20000;
static const uint32_t SIGN_EVERY_MS = 4000;
static const uint32_t FRAME_MS = 33;
static const uint32_t WIFI_GIVE_UP_MS = 5UL * 60 * 1000;

// Adafruit Matrix Portal S3 wiring (fixed on the board)
#define R1_PIN 42
#define G1_PIN 41
#define B1_PIN 40
#define R2_PIN 38
#define G2_PIN 39
#define B2_PIN 37
#define A_PIN 45
#define B_PIN 36
#define C_PIN 48
#define D_PIN 35
#define E_PIN 21
#define LAT_PIN 47
#define OE_PIN 14
#define CLK_PIN 2
#define BUTTON_UP_PIN 6      // "UP" button on the board  -> "a"
#define BUTTON_DOWN_PIN 7    // "DOWN" button on the board -> "b"
#define ACCEL_SDA 16
#define ACCEL_SCL 17
#define ACCEL_ADDR 0x19      // LIS3DH

// ---------------------------------------------------------------------------
// Shared state (network task writes, drawing loop reads)
// ---------------------------------------------------------------------------
struct PendingProgram {
  bool ready = false;
  std::string id, src, params;
  std::vector<GlowImage> images;
};
struct SignState {
  uint8_t brightness = 40;
  char tz[48] = "EST5EDT,M3.2.0,M11.1.0";
  GlowWeather weather;
  bool controller = false;       // someone has the controller open: listen for presses
  bool flipTilt = false;         // mirror tilt left/right (depends on how the board is mounted)
  char progId[64] = "";          // what the cloud wants playing ("" = nothing yet)
  uint32_t progVer = 0;
};
static SignState gState;
static PendingProgram gPending;
static SemaphoreHandle_t gLock;
static QueueHandle_t gInputs;                 // button events for the program
struct InputEvent { char name[8]; bool down; };

static volatile int gLastHttpCode = 0;
static volatile bool gUpdating = false;
static volatile bool gGotSign = false;
static char gError[128] = "";                  // last program error, reported on the next check-in
static char gRunningId[64] = "";
static uint32_t gRunningVer = 0;

static char gSsid[64] = "", gPass[64] = "";
static volatile bool gFirmwareConfirmed = false;

MatrixPanel_I2S_DMA* panel = nullptr;
static GlowRuntime runtime;

extern "C" bool verifyRollbackLater() { return true; }
static void confirmFirmware() {
  if (gFirmwareConfirmed) return;
  gFirmwareConfirmed = true;
  esp_ota_mark_app_valid_cancel_rollback();
  Serial.printf("[ota] firmware v%d confirmed good\n", FW_VERSION);
}

static void copyStr(char* dst, size_t n, const char* src) {
  strncpy(dst, src ? src : "", n - 1);
  dst[n - 1] = 0;
}

static void loadWifiCredentials() {
  Preferences prefs;
  prefs.begin("wifi", false);
  const bool compiledIn = strlen(WIFI_SSID) > 0 && strcmp(WIFI_SSID, "your-wifi-name") != 0;
  if (compiledIn) {
    copyStr(gSsid, sizeof gSsid, WIFI_SSID);
    copyStr(gPass, sizeof gPass, WIFI_PASSWORD);
    if (prefs.getString("ssid", "") != gSsid || prefs.getString("pass", "") != gPass) {
      prefs.putString("ssid", gSsid);
      prefs.putString("pass", gPass);
    }
  } else {
    prefs.getString("ssid", "").toCharArray(gSsid, sizeof gSsid);
    prefs.getString("pass", "").toCharArray(gPass, sizeof gPass);
  }
  prefs.end();
}

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------
static bool httpGetJson(const String& url, JsonDocument& doc, uint32_t timeoutMs = 10000) {
  WiFiClientSecure client;
  client.setInsecure();
  HTTPClient https;
  https.setTimeout(timeoutMs);
  if (!https.begin(client, url)) return false;
  int code = https.GET();
  gLastHttpCode = code;
  bool ok = false;
  if (code == HTTP_CODE_OK) {
    DeserializationError err = deserializeJson(doc, https.getStream());
    ok = !err;
    if (err) Serial.printf("[net] %s: bad JSON (%s)\n", url.c_str(), err.c_str());
  } else {
    Serial.printf("[net] %s -> HTTP %d\n", url.c_str(), code);
  }
  https.end();
  return ok;
}

static String urlEncode(const char* s) {
  String out;
  for (; *s; s++) {
    char c = *s;
    if (isalnum((unsigned char)c) || c == '-' || c == '_' || c == '.') out += c;
    else { char b[4]; snprintf(b, sizeof b, "%%%02X", (unsigned char)c); out += b; }
  }
  return out;
}

static std::vector<uint8_t> b64(const char* s) {
  std::vector<uint8_t> out;
  size_t n = strlen(s), got = 0;
  out.resize(n * 3 / 4 + 3);
  if (mbedtls_base64_decode(out.data(), out.size(), &got, (const unsigned char*)s, n) != 0) got = 0;
  out.resize(got);
  return out;
}

static void fetchProgram(const char* id, uint32_t ver) {
  JsonDocument doc;
  if (!httpGetJson(String(BASE_URL) + "/program?id=" + urlEncode(id), doc, 15000)) return;
  PendingProgram p;
  p.id = id;
  p.src = doc["src"] | "";
  p.params = doc["params"] | "{}";
  for (JsonObjectConst im : doc["img"].as<JsonArrayConst>()) {
    GlowImage g;
    g.name = im["n"] | "main";
    g.w = im["w"] | 0;
    g.h = im["h"] | 0;
    std::vector<uint8_t> px = b64(im["px"] | "");
    if (g.w <= 0 || g.h <= 0 || g.w > 256 || g.h > 256 || px.size() != (size_t)g.w * g.h * 2) continue;
    g.px.resize(g.w * g.h);
    for (int i = 0; i < g.w * g.h; i++) g.px[i] = px[i * 2] | (px[i * 2 + 1] << 8);
    std::vector<uint8_t> a = b64(im["a"] | "");
    if (a.size() * 8 >= (size_t)g.w * g.h) {
      g.alpha.resize(g.w * g.h);
      for (int i = 0; i < g.w * g.h; i++) g.alpha[i] = (a[i / 8] >> (i % 8)) & 1;
    }
    p.images.push_back(std::move(g));
  }
  p.ready = true;
  xSemaphoreTake(gLock, portMAX_DELAY);
  gPending = std::move(p);
  gRunningVer = ver;   // remembered so we don't download it again
  copyStr(gRunningId, sizeof gRunningId, id);
  xSemaphoreGive(gLock);
  Serial.printf("[net] program %s v%u downloaded\n", id, (unsigned)ver);
}

static void checkIn() {
  char err[sizeof gError];
  xSemaphoreTake(gLock, portMAX_DELAY);
  copyStr(err, sizeof err, gError);
  xSemaphoreGive(gLock);
  String url = String(BASE_URL) + "/sign?fw=" + FW_VERSION + "&h=" + ESP.getFreeHeap() + "&ps=" + ESP.getFreePsram();
  if (err[0]) url += "&err=" + urlEncode(err) + "&on=" + urlEncode(gRunningId);
  JsonDocument doc;
  if (!httpGetJson(url, doc)) return;
  if (err[0]) { xSemaphoreTake(gLock, portMAX_DELAY); if (!strcmp(gError, err)) gError[0] = 0; xSemaphoreGive(gLock); }

  SignState s;
  xSemaphoreTake(gLock, portMAX_DELAY);
  s = gState;
  xSemaphoreGive(gLock);
  s.brightness = doc["b"] | 40;
  const char* tz = doc["tz"] | s.tz;
  if (strcmp(tz, s.tz) != 0) { copyStr(s.tz, sizeof s.tz, tz); setenv("TZ", s.tz, 1); tzset(); }
  s.controller = (doc["ctl"] | 0) == 1;
  s.flipTilt = (doc["ft"] | 0) == 1;
  JsonObjectConst w = doc["w"];
  s.weather.valid = !w.isNull();
  if (s.weather.valid) {
    s.weather.temp = w["t"] | 0.0f; s.weather.hi = w["hi"] | 0.0f; s.weather.lo = w["lo"] | 0.0f;
    s.weather.code = w["c"] | 0; s.weather.day = (w["day"] | 1) == 1;
    copyStr(s.weather.desc, sizeof s.weather.desc, w["d"] | "");
    const char* u = w["u"] | "F"; s.weather.unit = u[0];
  }
  const char* id = doc["p"]["id"] | "";
  uint32_t ver = doc["p"]["v"] | 0;
  copyStr(s.progId, sizeof s.progId, id);
  s.progVer = ver;
  xSemaphoreTake(gLock, portMAX_DELAY);
  gState = s;
  bool changed = id[0] && (strcmp(id, gRunningId) != 0 || ver != gRunningVer);
  xSemaphoreGive(gLock);
  gGotSign = true;
  if (changed) fetchProgram(id, ver);
}

static void checkForUpdate() {
  WiFiClientSecure client;
  client.setInsecure();
  HTTPClient https;
  https.setTimeout(10000);
  https.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
  if (!https.begin(client, FW_VERSION_URL)) return;
  int code = https.GET();
  long latest = code == HTTP_CODE_OK ? https.getString().toInt() : -1;
  https.end();
  Serial.printf("[ota] running v%d, latest v%ld (HTTP %d)\n", FW_VERSION, latest, code);
  if (latest <= FW_VERSION) return;
  gUpdating = true;
  delay(200);
  WiFiClientSecure bin;
  bin.setInsecure();
  httpUpdate.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
  httpUpdate.rebootOnUpdate(true);
  t_httpUpdate_return r = httpUpdate.update(bin, FW_BIN_URL);
  Serial.printf("[ota] update failed (%d): %s\n", (int)r, httpUpdate.getLastErrorString().c_str());
  gUpdating = false;
}

static void netTask(void*) {
  uint32_t lastSign = 0, offlineSince = 0, lastAttempt = millis();
  uint32_t nextFw = millis() + FW_FIRST_CHECK_MS;
  bool first = true;
  for (;;) {
    uint32_t now = millis();
    if (WiFi.status() != WL_CONNECTED) {
      if (!offlineSince) offlineSince = now;
      if (!gSsid[0]) { vTaskDelay(pdMS_TO_TICKS(1000)); continue; }
      if (now - lastAttempt > 30000) { WiFi.disconnect(); WiFi.begin(gSsid, gPass); lastAttempt = now; }
      if (now - offlineSince > WIFI_GIVE_UP_MS) ESP.restart();
      vTaskDelay(pdMS_TO_TICKS(500));
      continue;
    }
    offlineSince = 0;
    if (first || now - lastSign >= SIGN_EVERY_MS) { lastSign = now; checkIn(); first = false; }
    if ((int32_t)(now - nextFw) >= 0) { nextFw = now + FW_CHECK_EVERY_MS; checkForUpdate(); }
    vTaskDelay(pdMS_TO_TICKS(100));
  }
}

// Phone controller: while it's open, keep a request waiting for the next presses.
static void inputTask(void*) {
  long since = -1;   // -1: ask where the presses are up to, then wait for newer ones
  for (;;) {
    bool on;
    xSemaphoreTake(gLock, portMAX_DELAY);
    on = gState.controller;
    xSemaphoreGive(gLock);
    if (!on || WiFi.status() != WL_CONNECTED) { vTaskDelay(pdMS_TO_TICKS(300)); continue; }
    JsonDocument doc;
    String url = String(BASE_URL) + "/input" + (since >= 0 ? "?since=" + String(since) : String(""));
    if (!httpGetJson(url, doc, 30000)) { vTaskDelay(pdMS_TO_TICKS(1000)); continue; }
    since = doc["seq"] | since;
    for (JsonArrayConst e : doc["ev"].as<JsonArrayConst>()) {
      InputEvent ev;
      copyStr(ev.name, sizeof ev.name, e[0] | "");
      ev.down = (e[1] | 0) == 1;
      xQueueSend(gInputs, &ev, 0);
    }
  }
}

// ---------------------------------------------------------------------------
// Accelerometer (LIS3DH)
// ---------------------------------------------------------------------------
static bool gAccelOk = false;
static int gDownAxis = 1, gSideAxis = 0;      // which raw axes point down / sideways
static float gDownSign = 1;

static bool accelWrite(uint8_t reg, uint8_t v) {
  Wire.beginTransmission(ACCEL_ADDR); Wire.write(reg); Wire.write(v);
  return Wire.endTransmission() == 0;
}
static bool accelRead(float out[3]) {
  if (!gAccelOk) return false;
  Wire.beginTransmission(ACCEL_ADDR); Wire.write(0x28 | 0x80);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(ACCEL_ADDR, 6) != 6) return false;
  for (int i = 0; i < 3; i++) {
    int16_t v = Wire.read() | (Wire.read() << 8);
    out[i] = (v >> 4) / 1000.0f;   // high-res mode: 1 mg per digit at +/-2 g
  }
  return true;
}
static void accelBegin() {
  Wire.begin(ACCEL_SDA, ACCEL_SCL);
  gAccelOk = accelWrite(0x20, 0x57) && accelWrite(0x23, 0x88);   // 100 Hz, all axes; high-res, +/-2 g
  float a[3];
  if (gAccelOk && accelRead(a)) {
    // The sign is upright when it starts: whichever axis feels gravity is "down".
    gDownAxis = 0;
    for (int i = 1; i < 3; i++) if (fabsf(a[i]) > fabsf(a[gDownAxis])) gDownAxis = i;
    gDownSign = a[gDownAxis] < 0 ? -1 : 1;
    gSideAxis = gDownAxis == 0 ? 1 : 0;
  }
  Serial.printf("[accel] %s, down = axis %d\n", gAccelOk ? "found" : "not found", gDownAxis);
}

// ---------------------------------------------------------------------------
// Drawing loop
// ---------------------------------------------------------------------------
enum Screen { SCREEN_BOOT, SCREEN_PROGRAM, SCREEN_ERROR };
static Screen screen = SCREEN_BOOT;
static uint32_t screenSince = 0, programOkSince = 0;
static std::string errorText;
static uint8_t appliedBrightness = 0;
static bool lastBtn[2] = {false, false};

static void showError(const std::string& msg) {
  Serial.printf("[program] error: %s\n", msg.c_str());
  xSemaphoreTake(gLock, portMAX_DELAY);
  copyStr(gError, sizeof gError, msg.c_str());
  xSemaphoreGive(gLock);
  errorText = msg;
  screen = SCREEN_ERROR;
  screenSince = millis();
}

static void startBoot() {
  std::string err;
  runtime.start(GLOW_BOOT_SRC, GLOW_BOOT_PARAMS, {}, err);
  screen = SCREEN_BOOT;
}

static const char* statusText() {
  if (gUpdating) return "UPDATING - KEEP POWER";
  if (!gSsid[0]) return "SET UP WIFI";
  wl_status_t ws = WiFi.status();
  if (ws == WL_NO_SSID_AVAIL) return "WIFI NOT FOUND";
  if (ws == WL_CONNECT_FAILED) return "WIFI PASSWORD?";
  if (ws != WL_CONNECTED) return "CONNECTING...";
  if (gLastHttpCode != 0 && gLastHttpCode != HTTP_CODE_OK) { static char b[24]; snprintf(b, sizeof b, "CLOUD ERROR %d", (int)gLastHttpCode); return b; }
  return "LOADING...";
}

static void blit(const GlowCanvas& c) {
  for (int y = 0; y < GLOW_H; y++)
    for (int x = 0; x < GLOW_W; x++) {
      uint32_t p = c.buf[y * GLOW_W + x];
      panel->drawPixelRGB888(x, y, p >> 16, (p >> 8) & 255, p & 255);
    }
  panel->flipDMABuffer();
}

void setup() {
  Serial.begin(115200);
  gLock = xSemaphoreCreateMutex();
  gInputs = xQueueCreate(32, sizeof(InputEvent));
  pinMode(BUTTON_UP_PIN, INPUT_PULLUP);
  pinMode(BUTTON_DOWN_PIN, INPUT_PULLUP);

  HUB75_I2S_CFG cfg(64, 32, 1);
  cfg.gpio.r1 = R1_PIN; cfg.gpio.g1 = G1_PIN; cfg.gpio.b1 = B1_PIN;
  cfg.gpio.r2 = R2_PIN; cfg.gpio.g2 = G2_PIN; cfg.gpio.b2 = B2_PIN;
  cfg.gpio.a = A_PIN; cfg.gpio.b = B_PIN; cfg.gpio.c = C_PIN; cfg.gpio.d = D_PIN; cfg.gpio.e = E_PIN;
  cfg.gpio.lat = LAT_PIN; cfg.gpio.oe = OE_PIN; cfg.gpio.clk = CLK_PIN;
  cfg.clkphase = false;
  cfg.double_buff = true;
  panel = new MatrixPanel_I2S_DMA(cfg);
  panel->begin();
  panel->setBrightness8(40);
  appliedBrightness = 40;

  accelBegin();
  loadWifiCredentials();
  Serial.printf("\n[boot] Glow firmware v%d, Wi-Fi \"%s\", PSRAM %u KB\n", FW_VERSION, gSsid, (unsigned)(ESP.getPsramSize() / 1024));
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  if (gSsid[0]) WiFi.begin(gSsid, gPass);
  configTzTime(gState.tz, "pool.ntp.org", "time.nist.gov");
  randomSeed(esp_random());

  startBoot();
  xTaskCreatePinnedToCore(netTask, "net", 16384, nullptr, 1, nullptr, 0);
  xTaskCreatePinnedToCore(inputTask, "input", 12288, nullptr, 1, nullptr, 0);
}

void loop() {
  static uint32_t lastFrame = 0;
  uint32_t now = millis();
  if (now - lastFrame < FRAME_MS) { delay(1); return; }
  lastFrame = now;

  // Snapshot shared state
  SignState s;
  PendingProgram p;
  xSemaphoreTake(gLock, portMAX_DELAY);
  s = gState;
  if (gPending.ready) { p = std::move(gPending); gPending.ready = false; }
  xSemaphoreGive(gLock);

  if (s.brightness != appliedBrightness) { panel->setBrightness8(s.brightness); appliedBrightness = s.brightness; }

  // A new program arrived: start it
  if (p.ready) {
    std::string err;
    if (runtime.start(p.src, p.params, std::move(p.images), err)) { screen = SCREEN_PROGRAM; programOkSince = now; }
    else showError(err);
  }

  // Environment for the program
  GlowEnv env;
  struct tm ti;
  if (getLocalTime(&ti, 0)) {
    env.clock = {ti.tm_year + 1900, ti.tm_mon + 1, ti.tm_mday, ti.tm_wday, ti.tm_hour, ti.tm_min, ti.tm_sec, now % 1000, true};
  }
  env.weather = s.weather;
  float a[3];
  if (accelRead(a)) {
    env.ay = a[gDownAxis] * gDownSign;
    env.ax = a[gSideAxis] * (s.flipTilt ? -1 : 1);
    env.az = a[3 - gDownAxis - gSideAxis];
  }

  // Buttons: board buttons and the phone controller
  std::string err;
  bool ok = true;
  const int pins[2] = {BUTTON_UP_PIN, BUTTON_DOWN_PIN};
  const char* names[2] = {"a", "b"};
  for (int i = 0; i < 2; i++) {
    bool down = digitalRead(pins[i]) == LOW;
    if (down != lastBtn[i]) {
      lastBtn[i] = down;
      if (screen == SCREEN_PROGRAM) ok = ok && runtime.button(names[i], down, err);
    }
  }
  InputEvent ev;
  while (xQueueReceive(gInputs, &ev, 0) == pdTRUE)
    if (screen == SCREEN_PROGRAM && ok) ok = runtime.button(ev.name, ev.down, err);

  if (screen == SCREEN_BOOT) {
    runtime.setGlobal("STATUS", statusText());
    // Nothing to play from the cloud yet: after 20 s online, show the offline clock
    if (gGotSign && !s.progId[0] && now > 20000) {
      if (runtime.start(GLOW_CLOCK_SRC, GLOW_CLOCK_PARAMS, {}, err)) screen = SCREEN_PROGRAM;
    }
  }
  if (screen == SCREEN_ERROR) {
    // "Oops" screen for 8 s, then the offline clock until the app sends something new
    GlowCanvas& c = const_cast<GlowCanvas&>(runtime.canvas());
    c.clearAll(0);
    c.pen = 0xff5566; c.setFont(nullptr); c.setTextSize(1); c.setTextWrap(false);
    c.setCursor(1, 1); c.print("OOPS!");
    c.pen = 0xbbbbbb;
    int w = errorText.size() * 6;
    int x = 64 - (int)((now - screenSince) / 40) % (w + 64);
    c.setCursor(x, 14); c.print(errorText.c_str());
    if (now - screenSince > 8000 + (uint32_t)w * 40) {
      if (runtime.start(GLOW_CLOCK_SRC, GLOW_CLOCK_PARAMS, {}, err)) screen = SCREEN_PROGRAM;
    }
    blit(c);
    return;
  }

  if (gUpdating && screen != SCREEN_BOOT) startBoot();
  if (ok && runtime.running()) ok = runtime.frame(now, env, err);
  if (!ok) { showError(err); return; }
  if (screen == SCREEN_PROGRAM && now - programOkSince > 60000) confirmFirmware();
  blit(runtime.canvas());
}
