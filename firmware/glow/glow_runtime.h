// Glow program engine: runs small Lua programs that draw on the 64x32 sign.
//
// A program is Lua source with a few optional functions:
//   function setup() ... end            once, when the program starts
//   function draw(t) ... end            every frame (~30 per second); t = seconds since start
//   function button(name, down) ... end phone controller / board buttons:
//                                       "up" "down" "left" "right" "a" "b" "board1" "board2"
// and a drawing API (see glow_runtime.cpp, and functions/glow/README in the app).
//
// This file only depends on Adafruit_GFX and Lua, so the desktop simulator
// (tools/glowsim) runs exactly the same code as the sign.
#pragma once

#include <Adafruit_GFX.h>
#include <stdint.h>
#include <string>
#include <vector>

struct lua_State;

static const int GLOW_W = 64, GLOW_H = 32;

// What the outside world tells a program.
struct GlowClock { int year = 2026, month = 1, day = 1, wday = 0, hour = 12, minute = 0, second = 0; uint32_t ms = 0; bool valid = false; };
struct GlowWeather { bool valid = false; float temp = 0, hi = 0, lo = 0; int code = 0; bool day = true; char desc[24] = ""; char unit = 'F'; };
struct GlowEnv {
  GlowClock clock;
  GlowWeather weather;
  float ax = 0, ay = 0, az = 1;   // accelerometer, in g (sign upright: y = 1 points down)
};

// An image a program can draw by name (uploaded photos, drawings).
struct GlowImage {
  std::string name;
  int w = 0, h = 0;
  std::vector<uint16_t> px;   // RGB565, row by row
  std::vector<uint8_t> alpha; // 0 = transparent (may be empty = all opaque)
};

// 24-bit canvas the program draws on (also gives programs getpixel()).
class GlowCanvas : public Adafruit_GFX {
 public:
  GlowCanvas() : Adafruit_GFX(GLOW_W, GLOW_H) { clearAll(0); }
  void drawPixel(int16_t x, int16_t y, uint16_t) override;   // unused: everything goes through setRGB
  void setRGB(int x, int y, uint32_t rgb) { if (x >= 0 && y >= 0 && x < GLOW_W && y < GLOW_H) buf[y * GLOW_W + x] = rgb & 0xFFFFFF; }
  uint32_t getRGB(int x, int y) const { return (x >= 0 && y >= 0 && x < GLOW_W && y < GLOW_H) ? buf[y * GLOW_W + x] : 0; }
  void clearAll(uint32_t rgb) { for (auto& p : buf) p = rgb & 0xFFFFFF; }
  uint32_t pen = 0xFFFFFF;    // color for Adafruit_GFX primitives (lines, circles, text)
  uint32_t buf[GLOW_W * GLOW_H];
};

class GlowRuntime {
 public:
  GlowRuntime();
  ~GlowRuntime();

  // Starts a program. paramsLua is a Lua expression for the P table (e.g. "{color=0xff0000}").
  // Returns false with a friendly message in `error` if it doesn't compile or setup() fails.
  bool start(const std::string& src, const std::string& paramsLua, std::vector<GlowImage> images, std::string& error);
  void stop();
  bool running() const { return L != nullptr; }

  // Draws one frame. Returns false (and sets error) if the program crashed.
  bool frame(uint32_t ms, const GlowEnv& env, std::string& error);
  // Delivers a button press/release to the program.
  bool button(const char* name, bool down, std::string& error);

  // Sets a global string the program can read (e.g. STATUS on the sign's own screens).
  void setGlobal(const char* name, const char* value);

  const GlowCanvas& canvas() const { return cv; }
  bool wantsInput() const { return hasButton; }   // program defines button()
  size_t memoryUsed() const { return memUsed; }

  // Limits (so a buggy program can't freeze the sign)
  size_t memLimit = 768 * 1024;
  long frameBudget = 4000000;   // Lua instructions per frame / setup()

  // internal, used by the Lua bindings
  GlowCanvas cv;
  const GlowEnv* env = nullptr;
  std::vector<GlowImage> images;
  size_t memUsed = 0;
  long budgetLeft = 0;
  uint32_t startMs = 0, lastMs = 0;
  bool started = false;

 private:
  lua_State* L = nullptr;
  bool hasDraw = false, hasButton = false;
  bool call(const char* fn, int nargs, std::string& error);
};

// "[string "program"]:12: attempt to index a nil value" -> "line 12: attempt to index a nil value"
std::string glowFriendlyError(const char* msg);

// RGB888 -> RGB565
static inline uint16_t glow565(uint32_t c) { return ((c >> 8) & 0xF800) | ((c >> 5) & 0x07E0) | ((c & 0xFF) >> 3); }
