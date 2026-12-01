#include "glow_runtime.h"

#include <Fonts/Picopixel.h>
#include <Fonts/TomThumb.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

extern "C" {
#include "src/lua/lauxlib.h"
#include "src/lua/lua.h"
#include "src/lua/lualib.h"
}

#ifdef ARDUINO_ARCH_ESP32
#include <esp_heap_caps.h>
static void* bigAlloc(size_t n) { void* p = heap_caps_malloc(n, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT); return p ? p : malloc(n); }
static void* bigRealloc(void* p, size_t n) { void* q = heap_caps_realloc(p, n, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT); return q ? q : realloc(p, n); }
#else
static void* bigAlloc(size_t n) { return malloc(n); }
static void* bigRealloc(void* p, size_t n) { return realloc(p, n); }
#endif

void GlowCanvas::drawPixel(int16_t x, int16_t y, uint16_t) { setRGB(x, y, pen); }

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
static GlowRuntime* rt(lua_State* L) {
  return *static_cast<GlowRuntime**>(lua_getextraspace(L));
}
static int ival(lua_State* L, int i) { return (int)lroundf((float)luaL_checknumber(L, i)); }
static int ivalOr(lua_State* L, int i, int d) { return lua_isnoneornil(L, i) ? d : ival(L, i); }
static uint32_t color(lua_State* L, int i, uint32_t d = 0xFFFFFF) {
  if (lua_isnoneornil(L, i)) return d;
  if (lua_type(L, i) == LUA_TSTRING) {   // "#ff8800" or "ff8800"
    const char* s = lua_tostring(L, i);
    if (*s == '#') s++;
    return (uint32_t)strtoul(s, nullptr, 16) & 0xFFFFFF;
  }
  return (uint32_t)luaL_checkinteger(L, i) & 0xFFFFFF;
}

std::string glowFriendlyError(const char* msg) {
  if (!msg) return "unknown error";
  std::string s = msg;
  const std::string tag = "[string \"program\"]:";
  size_t p;
  while ((p = s.find(tag)) != std::string::npos) s.replace(p, tag.size(), "line ");
  if (s.size() > 120) s = s.substr(0, 117) + "...";
  return s;
}

// ---------------------------------------------------------------------------
// drawing API
// ---------------------------------------------------------------------------
static int l_clear(lua_State* L) { rt(L)->cv.clearAll(color(L, 1, 0)); return 0; }
static int l_pixel(lua_State* L) { rt(L)->cv.setRGB(ival(L, 1), ival(L, 2), color(L, 3)); return 0; }
static int l_getpixel(lua_State* L) { lua_pushinteger(L, rt(L)->cv.getRGB(ival(L, 1), ival(L, 2))); return 1; }

static int l_rect(lua_State* L) {
  auto& c = rt(L)->cv; c.pen = color(L, 5);
  c.drawRect(ival(L, 1), ival(L, 2), ival(L, 3), ival(L, 4), 0);
  return 0;
}
static int l_fillrect(lua_State* L) {
  auto& c = rt(L)->cv; uint32_t col = color(L, 5);
  int x = ival(L, 1), y = ival(L, 2), w = ival(L, 3), h = ival(L, 4);
  for (int yy = y < 0 ? 0 : y; yy < y + h && yy < GLOW_H; yy++)
    for (int xx = x < 0 ? 0 : x; xx < x + w && xx < GLOW_W; xx++) c.setRGB(xx, yy, col);
  return 0;
}
static int l_line(lua_State* L) {
  auto& c = rt(L)->cv; c.pen = color(L, 5);
  c.drawLine(ival(L, 1), ival(L, 2), ival(L, 3), ival(L, 4), 0);
  return 0;
}
static int l_circle(lua_State* L) {
  auto& c = rt(L)->cv; c.pen = color(L, 4);
  c.drawCircle(ival(L, 1), ival(L, 2), ival(L, 3), 0);
  return 0;
}
static int l_fillcircle(lua_State* L) {
  auto& c = rt(L)->cv; c.pen = color(L, 4);
  c.fillCircle(ival(L, 1), ival(L, 2), ival(L, 3), 0);
  return 0;
}
static int l_triangle(lua_State* L) {
  auto& c = rt(L)->cv; c.pen = color(L, 7);
  c.drawTriangle(ival(L, 1), ival(L, 2), ival(L, 3), ival(L, 4), ival(L, 5), ival(L, 6), 0);
  return 0;
}
static int l_filltriangle(lua_State* L) {
  auto& c = rt(L)->cv; c.pen = color(L, 7);
  c.fillTriangle(ival(L, 1), ival(L, 2), ival(L, 3), ival(L, 4), ival(L, 5), ival(L, 6), 0);
  return 0;
}

// Bold 14-row digits (same as the MTA sign's big countdown digits)
struct DigitGlyph { char c; const char* r[14]; };
static const DigitGlyph DIGITS[] = {
  {'0', {".#####.", "#######", "##...##", "##...##", "##...##", "##...##", "##...##", "##...##", "##...##", "##...##", "##...##", "##...##", "#######", ".#####."}},
  {'1', {"..##", ".###", "####", "#.##", "..##", "..##", "..##", "..##", "..##", "..##", "..##", "..##", "..##", "..##"}},
  {'2', {".#####.", "#######", "##...##", ".....##", ".....##", "....###", "...###.", "..###..", ".###...", "###....", "##.....", "##.....", "#######", "#######"}},
  {'3', {".#####.", "#######", "##...##", ".....##", ".....##", "....###", "..####.", "..####.", "....###", ".....##", ".....##", "##...##", "#######", ".#####."}},
  {'4', {"##...##", "##...##", "##...##", "##...##", "##...##", "##...##", "#######", "#######", ".....##", ".....##", ".....##", ".....##", ".....##", ".....##"}},
  {'5', {"#######", "#######", "##.....", "##.....", "##.....", "######.", "#######", ".....##", ".....##", ".....##", ".....##", "##...##", "#######", ".#####."}},
  {'6', {".#####.", "#######", "##...##", "##.....", "##.....", "######.", "#######", "##...##", "##...##", "##...##", "##...##", "##...##", "#######", ".#####."}},
  {'7', {"#######", "#######", ".....##", ".....##", "....##.", "....##.", "...##..", "...##..", "..##...", "..##...", "..##...", "..##...", "..##...", "..##..."}},
  {'8', {".#####.", "#######", "##...##", "##...##", "##...##", "#######", ".#####.", "#######", "##...##", "##...##", "##...##", "##...##", "#######", ".#####."}},
  {'9', {".#####.", "#######", "##...##", "##...##", "##...##", "##...##", "#######", ".######", ".....##", ".....##", "##...##", "##...##", "#######", ".#####."}},
  {':', {"..", "..", "..", "##", "##", "..", "..", "..", "..", "##", "##", "..", "..", ".."}},
  {'-', {".....", ".....", ".....", ".....", ".....", ".....", "#####", "#####", ".....", ".....", ".....", ".....", ".....", "....."}},
};
static const DigitGlyph* digitGlyph(char c) {
  for (const auto& g : DIGITS) if (g.c == c) return &g;
  return nullptr;
}
// Draws `s` in the bold digit font (digits, ':', '-', ' '; anything else uses the big font).
static int drawDigits(GlowCanvas& c, const char* s, int x, int y, bool draw) {
  int cx = x;
  for (; *s; s++) {
    const DigitGlyph* g = digitGlyph(*s);
    if (*s == ' ') { cx += 4; continue; }
    if (!g) {   // fallback: classic font at size 2, bottom-aligned
      c.setFont(nullptr); c.setTextSize(2);
      if (draw) { c.setCursor(cx, y); c.print(*s); }
      cx += 12;
      continue;
    }
    int w = (int)strlen(g->r[0]);
    if (draw)
      for (int r = 0; r < 14; r++)
        for (int k = 0; k < w; k++)
          if (g->r[r][k] == '#') c.setRGB(cx + k, y + r, c.pen);
    cx += w + 1;
  }
  return cx - x;
}

// Fonts: "tiny" (3x5), "pico" (3x5, narrow), "normal" (5x7, default), "big" (10x14),
//        "digits" (bold 7x14 numbers for clocks and scores)
struct FontPick { const GFXfont* f; int size; int baseline; };
static FontPick font(lua_State* L, int i) {
  const char* name = luaL_optstring(L, i, "normal");
  if (!strcmp(name, "tiny")) return {&TomThumb, 1, 5};
  if (!strcmp(name, "pico")) return {&Picopixel, 1, 5};
  if (!strcmp(name, "big")) return {nullptr, 2, 0};
  return {nullptr, 1, 0};
}
// Advance width: how far the next text would start (letters plus their normal gaps).
static int advance(const FontPick& f, const char* s) {
  int w = 0;
  for (; *s; s++) {
    unsigned char ch = (unsigned char)*s;
    if (!f.f) { w += 6 * f.size; continue; }
    if (ch < f.f->first || ch > f.f->last) continue;
    w += pgm_read_byte(&f.f->glyph[ch - f.f->first].xAdvance) * f.size;
  }
  return w;
}
// text(str, x, y, color, font) -- x, y = top-left. Returns the advance width.
static int l_text(lua_State* L) {
  auto& c = rt(L)->cv;
  const char* s = luaL_tolstring(L, 1, nullptr);
  int x = ival(L, 2), y = ival(L, 3);
  c.pen = color(L, 4);
  if (!strcmp(luaL_optstring(L, 5, ""), "digits")) { lua_pushinteger(L, drawDigits(c, s, x, y, true)); return 1; }
  FontPick f = font(L, 5);
  c.setFont(f.f); c.setTextSize(f.size); c.setTextWrap(false);
  c.setTextColor(1);   // any value: drawPixel uses the pen; color == bg would draw a background
  c.setCursor(x, y + f.baseline);
  c.print(s);
  c.setFont(nullptr); c.setTextSize(1);
  lua_pushinteger(L, advance(f, s));
  return 1;
}
static int l_textwidth(lua_State* L) {
  auto& c = rt(L)->cv;
  const char* s = luaL_tolstring(L, 1, nullptr);
  if (!strcmp(luaL_optstring(L, 2, ""), "digits")) { lua_pushinteger(L, drawDigits(c, s, 0, 0, false)); return 1; }
  lua_pushinteger(L, advance(font(L, 2), s));
  return 1;
}

static int l_rgb(lua_State* L) {
  auto clampc = [](double v) { return v < 0 ? 0 : v > 255 ? 255 : (int)v; };
  lua_pushinteger(L, (clampc(luaL_checknumber(L, 1)) << 16) | (clampc(luaL_checknumber(L, 2)) << 8) | clampc(luaL_checknumber(L, 3)));
  return 1;
}
// hsv(h 0-360, s 0-1, v 0-1)
static int l_hsv(lua_State* L) {
  double h = fmod(luaL_checknumber(L, 1), 360.0); if (h < 0) h += 360;
  double s = luaL_optnumber(L, 2, 1), v = luaL_optnumber(L, 3, 1);
  s = s < 0 ? 0 : s > 1 ? 1 : s; v = v < 0 ? 0 : v > 1 ? 1 : v;
  double cc = v * s, x = cc * (1 - fabs(fmod(h / 60.0, 2) - 1)), m = v - cc, r, g, b;
  if (h < 60) { r = cc; g = x; b = 0; } else if (h < 120) { r = x; g = cc; b = 0; } else if (h < 180) { r = 0; g = cc; b = x; }
  else if (h < 240) { r = 0; g = x; b = cc; } else if (h < 300) { r = x; g = 0; b = cc; } else { r = cc; g = 0; b = x; }
  lua_pushinteger(L, ((int)lround((r + m) * 255) << 16) | ((int)lround((g + m) * 255) << 8) | (int)lround((b + m) * 255));
  return 1;
}
// mix(c1, c2, f): blend two colors (f 0 -> c1, 1 -> c2)
static int l_mix(lua_State* L) {
  uint32_t a = color(L, 1), b = color(L, 2);
  double f = luaL_checknumber(L, 3); f = f < 0 ? 0 : f > 1 ? 1 : f;
  auto ch = [&](int sh) { return (int)lround(((a >> sh) & 255) * (1 - f) + ((b >> sh) & 255) * f) << sh; };
  lua_pushinteger(L, ch(16) | ch(8) | ch(0));
  return 1;
}

// image(name, x, y)
static int l_image(lua_State* L) {
  GlowRuntime* r = rt(L);
  const char* name = luaL_checkstring(L, 1);
  int x = ivalOr(L, 2, 0), y = ivalOr(L, 3, 0);
  for (const auto& im : r->images) {
    if (im.name != name) continue;
    for (int yy = 0; yy < im.h; yy++)
      for (int xx = 0; xx < im.w; xx++) {
        size_t i = yy * im.w + xx;
        if (!im.alpha.empty() && !im.alpha[i]) continue;
        uint16_t p = im.px[i];
        uint32_t rgb = ((uint32_t)((p >> 11) & 31) * 255 / 31) << 16 | ((uint32_t)((p >> 5) & 63) * 255 / 63) << 8 | (uint32_t)(p & 31) * 255 / 31;
        r->cv.setRGB(x + xx, y + yy, rgb);
      }
    lua_pushboolean(L, 1);
    return 1;
  }
  lua_pushboolean(L, 0);
  return 1;
}

// sprite(rows, palette, x, y [, flip [, scale]])
//   rows: {"..rr..", ".rrrr."}   palette: {r = 0xff0000}   "." or a missing color = transparent
static int l_sprite(lua_State* L) {
  GlowRuntime* r = rt(L);
  luaL_checktype(L, 1, LUA_TTABLE);
  luaL_checktype(L, 2, LUA_TTABLE);
  int x = ival(L, 3), y = ival(L, 4);
  bool flip = lua_toboolean(L, 5);
  int sc = ivalOr(L, 6, 1); if (sc < 1) sc = 1; if (sc > 8) sc = 8;
  uint32_t cache[128]; bool known[128] = {false}, has[128] = {false};
  int n = (int)lua_rawlen(L, 1);
  for (int row = 0; row < n; row++) {
    lua_rawgeti(L, 1, row + 1);
    size_t len; const char* s = lua_tolstring(L, -1, &len);
    for (size_t col = 0; s && col < len; col++) {
      unsigned char ch = (unsigned char)s[col];
      if (ch == '.' || ch == ' ' || ch >= 128) continue;
      if (!known[ch]) {
        char key[2] = {(char)ch, 0};
        lua_getfield(L, 2, key);
        if (lua_isinteger(L, -1) || lua_type(L, -1) == LUA_TSTRING) { has[ch] = true; cache[ch] = color(L, -1); }
        lua_pop(L, 1);
        known[ch] = true;
      }
      if (!has[ch]) continue;
      int cx = flip ? (int)(len - 1 - col) : (int)col;
      for (int dy = 0; dy < sc; dy++)
        for (int dx = 0; dx < sc; dx++) r->cv.setRGB(x + cx * sc + dx, y + row * sc + dy, cache[ch]);
    }
    lua_pop(L, 1);
  }
  return 0;
}

// now(): {year, month, day, wday (0 = Sunday), hour, min, sec, ms}
static int l_now(lua_State* L) {
  const GlowEnv* e = rt(L)->env;
  GlowClock c = e ? e->clock : GlowClock();
  lua_createtable(L, 0, 9);
  auto set = [&](const char* k, int v) { lua_pushinteger(L, v); lua_setfield(L, -2, k); };
  set("year", c.year); set("month", c.month); set("day", c.day); set("wday", c.wday);
  set("hour", c.hour); set("min", c.minute); set("sec", c.second); set("ms", c.ms);
  lua_pushboolean(L, c.valid); lua_setfield(L, -2, "valid");
  return 1;
}
// weather(): {temp, hi, lo, code, desc, day, unit} or nil
static int l_weather(lua_State* L) {
  const GlowEnv* e = rt(L)->env;
  if (!e || !e->weather.valid) { lua_pushnil(L); return 1; }
  const GlowWeather& w = e->weather;
  lua_createtable(L, 0, 7);
  lua_pushnumber(L, w.temp); lua_setfield(L, -2, "temp");
  lua_pushnumber(L, w.hi); lua_setfield(L, -2, "hi");
  lua_pushnumber(L, w.lo); lua_setfield(L, -2, "lo");
  lua_pushinteger(L, w.code); lua_setfield(L, -2, "code");
  lua_pushstring(L, w.desc); lua_setfield(L, -2, "desc");
  lua_pushboolean(L, w.day); lua_setfield(L, -2, "day");
  char u[2] = {w.unit, 0}; lua_pushstring(L, u); lua_setfield(L, -2, "unit");
  return 1;
}
// tilt(): x, y, z in g (sign upright and still: 0, 1, 0)
static int l_tilt(lua_State* L) {
  const GlowEnv* e = rt(L)->env;
  lua_pushnumber(L, e ? e->ax : 0); lua_pushnumber(L, e ? e->ay : 1); lua_pushnumber(L, e ? e->az : 0);
  return 3;
}
static int l_print(lua_State*) { return 0; }   // programs may print while testing; the sign ignores it

// ---------------------------------------------------------------------------
// runtime
// ---------------------------------------------------------------------------
static void* limitedAlloc(void* ud, void* ptr, size_t osize, size_t nsize) {
  GlowRuntime* r = static_cast<GlowRuntime*>(ud);
  size_t old = ptr ? osize : 0;
  if (nsize == 0) { free(ptr); r->memUsed -= old; return nullptr; }
  if (r->memUsed - old + nsize > r->memLimit) return nullptr;   // Lua turns this into "not enough memory"
  void* p = ptr ? bigRealloc(ptr, nsize) : bigAlloc(nsize);
  if (p) r->memUsed = r->memUsed - old + nsize;
  return p;
}

static void budgetHook(lua_State* L, lua_Debug*) {
  GlowRuntime* r = rt(L);
  r->budgetLeft -= 1000;
  if (r->budgetLeft < 0) luaL_error(L, "the program is taking too long (an endless loop?)");
}

GlowRuntime::GlowRuntime() {}
GlowRuntime::~GlowRuntime() { stop(); }

void GlowRuntime::stop() {
  if (L) lua_close(L);
  L = nullptr;
  hasDraw = hasButton = false;
  started = false;
}

static const luaL_Reg API[] = {
  {"clear", l_clear}, {"pixel", l_pixel}, {"getpixel", l_getpixel},
  {"rect", l_rect}, {"fillrect", l_fillrect}, {"line", l_line},
  {"circle", l_circle}, {"fillcircle", l_fillcircle}, {"triangle", l_triangle}, {"filltriangle", l_filltriangle},
  {"text", l_text}, {"textwidth", l_textwidth},
  {"rgb", l_rgb}, {"hsv", l_hsv}, {"mix", l_mix},
  {"image", l_image}, {"sprite", l_sprite},
  {"now", l_now}, {"weather", l_weather}, {"tilt", l_tilt}, {"print", l_print},
  {nullptr, nullptr},
};

bool GlowRuntime::call(const char* fn, int nargs, std::string& error) {
  // stack: function, args
  budgetLeft = frameBudget;
  if (lua_pcall(L, nargs, 0, 0) != LUA_OK) {
    error = glowFriendlyError(lua_tostring(L, -1));
    lua_pop(L, 1);
    return false;
  }
  (void)fn;
  return true;
}

bool GlowRuntime::start(const std::string& src, const std::string& paramsLua, std::vector<GlowImage> imgs, std::string& error) {
  stop();
  images = std::move(imgs);
  memUsed = 0;
  L = lua_newstate(limitedAlloc, this);
  if (!L) { error = "out of memory"; return false; }
  *static_cast<GlowRuntime**>(lua_getextraspace(L)) = this;

  // Safe standard libraries only (no files, no OS access)
  static const luaL_Reg libs[] = {
    {LUA_GNAME, luaopen_base}, {LUA_TABLIBNAME, luaopen_table}, {LUA_STRLIBNAME, luaopen_string},
    {LUA_MATHLIBNAME, luaopen_math}, {LUA_UTF8LIBNAME, luaopen_utf8}, {LUA_COLIBNAME, luaopen_coroutine},
  };
  for (const auto& lib : libs) { luaL_requiref(L, lib.name, lib.func, 1); lua_pop(L, 1); }
  for (const char* banned : {"dofile", "loadfile", "collectgarbage"}) { lua_pushnil(L); lua_setglobal(L, banned); }
  lua_pushglobaltable(L);
  luaL_setfuncs(L, API, 0);
  lua_pop(L, 1);
  lua_pushinteger(L, GLOW_W); lua_setglobal(L, "W");
  lua_pushinteger(L, GLOW_H); lua_setglobal(L, "H");
  lua_sethook(L, budgetHook, LUA_MASKCOUNT, 1000);

  // P = parameters from the app
  budgetLeft = frameBudget;
  std::string p = "return " + (paramsLua.empty() ? std::string("{}") : paramsLua);
  if (luaL_loadbufferx(L, p.c_str(), p.size(), "params", "t") != LUA_OK || lua_pcall(L, 0, 1, 0) != LUA_OK) {
    lua_pop(L, 1);
    lua_newtable(L);
  }
  if (!lua_istable(L, -1)) { lua_pop(L, 1); lua_newtable(L); }
  lua_setglobal(L, "P");

  if (luaL_loadbufferx(L, src.c_str(), src.size(), "=[string \"program\"]", "t") != LUA_OK) {
    error = glowFriendlyError(lua_tostring(L, -1));
    stop();
    return false;
  }
  if (!call("main", 0, error)) { stop(); return false; }

  lua_getglobal(L, "draw"); hasDraw = lua_isfunction(L, -1); lua_pop(L, 1);
  lua_getglobal(L, "button"); hasButton = lua_isfunction(L, -1); lua_pop(L, 1);
  if (!hasDraw) { error = "the program needs a draw(t) function"; stop(); return false; }
  cv.clearAll(0);
  lua_getglobal(L, "setup");
  if (lua_isfunction(L, -1)) {
    if (!call("setup", 0, error)) { stop(); return false; }
  } else {
    lua_pop(L, 1);
  }
  started = false;
  return true;
}

bool GlowRuntime::frame(uint32_t ms, const GlowEnv& e, std::string& error) {
  if (!L) return false;
  env = &e;
  if (!started) { startMs = ms; started = true; }
  lastMs = ms;
  lua_getglobal(L, "draw");
  lua_pushnumber(L, (ms - startMs) / 1000.0);
  if (!call("draw", 1, error)) { stop(); return false; }
  // Keep memory in check between frames
  lua_gc(L, LUA_GCSTEP, 0);
  return true;
}

void GlowRuntime::setGlobal(const char* name, const char* value) {
  if (!L) return;
  lua_pushstring(L, value);
  lua_setglobal(L, name);
}

bool GlowRuntime::button(const char* name, bool down, std::string& error) {
  if (!L || !hasButton) return true;
  lua_getglobal(L, "button");
  lua_pushstring(L, name);
  lua_pushboolean(L, down);
  if (!call("button", 2, error)) { stop(); return false; }
  return true;
}
