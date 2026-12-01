// The Glow program engine in JavaScript (Lua via fengari): the same drawing API
// as the sign (firmware/glow/glow_runtime.cpp), with the same pixel algorithms
// (ported from Adafruit_GFX) and fonts, so previews match the sign.
//
// Used in two places:
//   - the cloud, to test-run programs (e.g. ones Gemini wrote) before saving them
//   - the Glow app, to preview programs live on the phone
//
// Works in Node (require) and the browser (window.GlowEngine), given fengari.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("fengari"), require("./fonts.json"));
  else root.GlowEngine = factory(root.fengari, root.GLOW_FONTS);
})(typeof self !== "undefined" ? self : this, function (fengari, FONTS) {
  const { lua, lauxlib, lualib, to_luastring: S } = fengari;
  const W = 64, H = 32;

  const lround = (n) => (n < 0 ? -Math.round(-n) : Math.round(n));
  const fround = (n) => lround(Math.fround(n));   // the sign rounds via float (lroundf((float)n))

  class Engine {
    constructor() {
      this.buf = new Uint32Array(W * H);
      this.images = [];
      this.env = { clock: null, weather: null, tilt: [0, 1, 0] };
      this.frameBudget = 4000000;
      this.budgetLeft = 0;
      this.L = null;
      this.lastWork = 0;
    }

    // ---- canvas ----
    set(x, y, c) { x = Math.floor(x); y = Math.floor(y); if (x >= 0 && y >= 0 && x < W && y < H) this.buf[y * W + x] = c & 0xffffff; }
    get(x, y) { return x >= 0 && y >= 0 && x < W && y < H ? this.buf[y * W + x] : 0; }
    vline(x, y, h, c) { for (let i = 0; i < h; i++) this.set(x, y + i, c); }
    hline(x, y, w, c) { for (let i = 0; i < w; i++) this.set(x + i, y, c); }
    fillRect(x, y, w, h, c) { for (let yy = Math.max(0, y); yy < y + h && yy < H; yy++) for (let xx = Math.max(0, x); xx < x + w && xx < W; xx++) this.set(xx, yy, c); }

    // Adafruit_GFX::writeLine (Bresenham)
    line(x0, y0, x1, y1, c) {
      if (x0 === x1) { if (y0 > y1) [y0, y1] = [y1, y0]; this.vline(x0, y0, y1 - y0 + 1, c); return; }
      if (y0 === y1) { if (x0 > x1) [x0, x1] = [x1, x0]; this.hline(x0, y0, x1 - x0 + 1, c); return; }
      const steep = Math.abs(y1 - y0) > Math.abs(x1 - x0);
      if (steep) { [x0, y0] = [y0, x0]; [x1, y1] = [y1, x1]; }
      if (x0 > x1) { [x0, x1] = [x1, x0]; [y0, y1] = [y1, y0]; }
      const dx = x1 - x0, dy = Math.abs(y1 - y0);
      let err = Math.trunc(dx / 2);
      const ystep = y0 < y1 ? 1 : -1;
      for (; x0 <= x1; x0++) {
        if (steep) this.set(y0, x0, c); else this.set(x0, y0, c);
        err -= dy;
        if (err < 0) { y0 += ystep; err += dx; }
      }
    }
    rect(x, y, w, h, c) { this.hline(x, y, w, c); this.hline(x, y + h - 1, w, c); this.vline(x, y, h, c); this.vline(x + w - 1, y, h, c); }
    circle(x0, y0, r, c) {
      let f = 1 - r, ddx = 1, ddy = -2 * r, x = 0, y = r;
      this.set(x0, y0 + r, c); this.set(x0, y0 - r, c); this.set(x0 + r, y0, c); this.set(x0 - r, y0, c);
      while (x < y) {
        if (f >= 0) { y--; ddy += 2; f += ddy; }
        x++; ddx += 2; f += ddx;
        for (const [a, b] of [[x, y], [-x, y], [x, -y], [-x, -y], [y, x], [-y, x], [y, -x], [-y, -x]]) this.set(x0 + a, y0 + b, c);
      }
    }
    fillCircle(x0, y0, r, c) {
      this.vline(x0, y0 - r, 2 * r + 1, c);
      let f = 1 - r, ddx = 1, ddy = -2 * r, x = 0, y = r, px = x, py = y;
      const delta = 1;
      while (x < y) {
        if (f >= 0) { y--; ddy += 2; f += ddy; }
        x++; ddx += 2; f += ddx;
        if (x < y + 1) { this.vline(x0 + x, y0 - y, 2 * y + delta, c); this.vline(x0 - x, y0 - y, 2 * y + delta, c); }
        if (y !== py) { this.vline(x0 + py, y0 - px, 2 * px + delta, c); this.vline(x0 - py, y0 - px, 2 * px + delta, c); py = y; }
        px = x;
      }
    }
    // Adafruit_GFX::fillTriangle
    fillTriangle(x0, y0, x1, y1, x2, y2, c) {
      if (y0 > y1) { [y0, y1] = [y1, y0]; [x0, x1] = [x1, x0]; }
      if (y1 > y2) { [y2, y1] = [y1, y2]; [x2, x1] = [x1, x2]; }
      if (y0 > y1) { [y0, y1] = [y1, y0]; [x0, x1] = [x1, x0]; }
      if (y0 === y2) {
        let a = x0, b = x0;
        if (x1 < a) a = x1; else if (x1 > b) b = x1;
        if (x2 < a) a = x2; else if (x2 > b) b = x2;
        this.hline(a, y0, b - a + 1, c);
        return;
      }
      const dx01 = x1 - x0, dy01 = y1 - y0, dx02 = x2 - x0, dy02 = y2 - y0, dx12 = x2 - x1, dy12 = y2 - y1;
      let sa = 0, sb = 0, y, last = y1 === y2 ? y1 : y1 - 1;
      for (y = y0; y <= last; y++) {
        let a = x0 + Math.trunc(sa / dy01), b = x0 + Math.trunc(sb / dy02);
        sa += dx01; sb += dx02;
        if (a > b) [a, b] = [b, a];
        this.hline(a, y, b - a + 1, c);
      }
      sa = dx12 * (y - y1); sb = dx02 * (y - y0);
      for (; y <= y2; y++) {
        let a = x1 + Math.trunc(sa / dy12), b = x0 + Math.trunc(sb / dy02);
        sa += dx12; sb += dx02;
        if (a > b) [a, b] = [b, a];
        this.hline(a, y, b - a + 1, c);
      }
    }

    // ---- text ----
    font(name) {
      if (name === "tiny") return { f: FONTS.tiny, size: 1, base: 5 };
      if (name === "pico") return { f: FONTS.pico, size: 1, base: 5 };
      if (name === "big") return { f: null, size: 2, base: 0 };
      return { f: null, size: 1, base: 0 };
    }
    classicChar(x, y, ch, c, size) {
      for (let i = 0; i < 5; i++) {
        let line = FONTS.classic[ch * 5 + i];
        for (let j = 0; j < 8; j++, line >>= 1) {
          if (line & 1) { if (size === 1) this.set(x + i, y + j, c); else this.fillRect(x + i * size, y + j * size, size, size, c); }
        }
      }
    }
    gfxChar(f, x, y, ch, c) {
      const g = f.glyphs[ch - f.first];
      let bo = g[0], bits = 0, bit = 0;
      const [, w, h, , xo, yo] = g;
      for (let yy = 0; yy < h; yy++)
        for (let xx = 0; xx < w; xx++) {
          if (!(bit++ & 7)) bits = f.bitmap[bo++];
          if (bits & 0x80) this.set(x + xo + xx, y + yo + yy, c);
          bits = (bits << 1) & 0xff;
        }
    }
    advance(fp, s) {
      let w = 0;
      for (const ch of Buffer_bytes(s)) {
        if (!fp.f) { w += 6 * fp.size; continue; }
        if (ch < fp.f.first || ch > fp.f.last) continue;
        w += fp.f.glyphs[ch - fp.f.first][3] * fp.size;
      }
      return w;
    }
    digits(s, x, y, c, draw) {
      let cx = x;
      for (const ch of Buffer_bytes(s)) {
        const k = String.fromCharCode(ch);
        if (k === " ") { cx += 4; continue; }
        const g = FONTS.digits[k];
        if (!g) { if (draw) this.classicChar(cx, y, ch, c, 2); cx += 12; continue; }
        if (draw) for (let r = 0; r < 14; r++) for (let i = 0; i < g[r].length; i++) if (g[r][i] === "#") this.set(cx + i, y + r, c);
        cx += g[0].length + 1;
      }
      return cx - x;
    }
    text(s, x, y, c, fontName) {
      if (fontName === "digits") return this.digits(s, x, y, c, true);
      const fp = this.font(fontName);
      let cx = x;
      const cy = y + fp.base;
      for (const ch of Buffer_bytes(s)) {
        if (ch === 10 || ch === 13) continue;
        if (!fp.f) { this.classicChar(cx, cy, ch, c, fp.size); cx += 6 * fp.size; }
        else if (ch >= fp.f.first && ch <= fp.f.last) { this.gfxChar(fp.f, cx, cy, ch, c); cx += fp.f.glyphs[ch - fp.f.first][3]; }
      }
      return this.advance(fp, s);
    }

    // ---- program lifecycle ----
    start(src, paramsLua, images = []) {
      this.stop();
      this.images = images;
      const L = lauxlib.luaL_newstate();
      this.L = L;
      for (const [name, open] of [["_G", lualib.luaopen_base], [lualib.LUA_TABLIBNAME, lualib.luaopen_table],
        [lualib.LUA_STRLIBNAME, lualib.luaopen_string], [lualib.LUA_MATHLIBNAME, lualib.luaopen_math],
        [lualib.LUA_UTF8LIBNAME, lualib.luaopen_utf8], [lualib.LUA_COLIBNAME, lualib.luaopen_coroutine]]) {
        lauxlib.luaL_requiref(L, S(name), open, 1);
        lua.lua_pop(L, 1);
      }
      for (const banned of ["dofile", "loadfile", "collectgarbage"]) { lua.lua_pushnil(L); lua.lua_setglobal(L, S(banned)); }
      this.register();
      lua.lua_pushinteger(L, W); lua.lua_setglobal(L, S("W"));
      lua.lua_pushinteger(L, H); lua.lua_setglobal(L, S("H"));
      lua.lua_sethook(L, () => {
        this.budgetLeft -= 1000;
        if (this.budgetLeft < 0) lauxlib.luaL_error(L, S("the program is taking too long (an endless loop?)"));
      }, lua.LUA_MASKCOUNT, 1000);

      this.budgetLeft = this.frameBudget;
      const p = "return " + (paramsLua || "{}");
      if (lauxlib.luaL_loadbufferx(L, S(p), null, S("params"), S("t")) !== lua.LUA_OK || lua.lua_pcall(L, 0, 1, 0) !== lua.LUA_OK) {
        lua.lua_pop(L, 1); lua.lua_newtable(L);
      }
      if (!lua.lua_istable(L, -1)) { lua.lua_pop(L, 1); lua.lua_newtable(L); }
      lua.lua_setglobal(L, S("P"));

      if (lauxlib.luaL_loadbufferx(L, S(src), null, S('=[string "program"]'), S("t")) !== lua.LUA_OK) {
        const e = friendly(lua.lua_tojsstring(L, -1)); this.stop(); throw new Error(e);
      }
      this.call(0, "main");
      lua.lua_getglobal(L, S("draw")); this.hasDraw = lua.lua_isfunction(L, -1); lua.lua_pop(L, 1);
      lua.lua_getglobal(L, S("button")); this.hasButton = lua.lua_isfunction(L, -1); lua.lua_pop(L, 1);
      if (!this.hasDraw) { this.stop(); throw new Error("the program needs a draw(t) function"); }
      this.buf.fill(0);
      lua.lua_getglobal(L, S("setup"));
      if (lua.lua_isfunction(L, -1)) this.call(0, "setup"); else lua.lua_pop(L, 1);
      this.startMs = null;
    }
    stop() { this.L = null; }
    running() { return Boolean(this.L); }
    call(nargs) {
      this.budgetLeft = this.frameBudget;
      if (lua.lua_pcall(this.L, nargs, 0, 0) !== lua.LUA_OK) {
        const e = friendly(lua.lua_tojsstring(this.L, -1));
        this.stop();
        throw new Error(e);
      }
      this.lastWork = this.frameBudget - this.budgetLeft;
    }
    frame(ms) {
      if (!this.L) return;
      if (this.startMs === null) this.startMs = ms;
      lua.lua_getglobal(this.L, S("draw"));
      lua.lua_pushnumber(this.L, (ms - this.startMs) / 1000);
      this.call(1);
    }
    button(name, down) {
      if (!this.L || !this.hasButton) return;
      lua.lua_getglobal(this.L, S("button"));
      lua.lua_pushstring(this.L, S(name));
      lua.lua_pushboolean(this.L, down);
      this.call(2);
    }
    setGlobal(name, value) { if (this.L) { lua.lua_pushstring(this.L, S(value)); lua.lua_setglobal(this.L, S(name)); } }

    // ---- Lua API ----
    register() {
      const L = this.L, E = this;
      const ival = (i) => fround(lauxlib.luaL_checknumber(L, i));
      const ivalOr = (i, d) => (lua.lua_isnoneornil(L, i) ? d : ival(i));
      const color = (i, d = 0xffffff) => {
        if (lua.lua_isnoneornil(L, i)) return d;
        if (lua.lua_type(L, i) === lua.LUA_TSTRING) return parseInt(lua.lua_tojsstring(L, i).replace(/^#/, ""), 16) & 0xffffff || 0;
        return Number(lauxlib.luaL_checkinteger(L, i)) & 0xffffff;
      };
      const str = (i) => { const s = lauxlib.luaL_tolstring(L, i); return s; };   // Uint8Array
      const optStr = (i, d) => (lua.lua_isnoneornil(L, i) ? d : lua.lua_tojsstring(L, i));
      const fns = {
        clear: () => { E.buf.fill(color(1, 0)); return 0; },
        pixel: () => { E.set(ival(1), ival(2), color(3)); return 0; },
        getpixel: () => { lua.lua_pushinteger(L, E.get(ival(1), ival(2))); return 1; },
        rect: () => { E.rect(ival(1), ival(2), ival(3), ival(4), color(5)); return 0; },
        fillrect: () => { E.fillRect(ival(1), ival(2), ival(3), ival(4), color(5)); return 0; },
        line: () => { E.line(ival(1), ival(2), ival(3), ival(4), color(5)); return 0; },
        circle: () => { E.circle(ival(1), ival(2), ival(3), color(4)); return 0; },
        fillcircle: () => { E.fillCircle(ival(1), ival(2), ival(3), color(4)); return 0; },
        triangle: () => { const c = color(7); const p = [1, 2, 3, 4, 5, 6].map(ival); E.line(p[0], p[1], p[2], p[3], c); E.line(p[2], p[3], p[4], p[5], c); E.line(p[4], p[5], p[0], p[1], c); return 0; },
        filltriangle: () => { const p = [1, 2, 3, 4, 5, 6].map(ival); E.fillTriangle(...p, color(7)); return 0; },
        text: () => { const s = str(1); const x = ival(2), y = ival(3); lua.lua_pushinteger(L, E.text(s, x, y, color(4), optStr(5, "normal"))); return 1; },
        textwidth: () => {
          const s = str(1); const f = optStr(2, "normal");
          lua.lua_pushinteger(L, f === "digits" ? E.digits(s, 0, 0, 0, false) : E.advance(E.font(f), s)); return 1;
        },
        rgb: () => {
          const c = (i) => Math.max(0, Math.min(255, Math.trunc(lauxlib.luaL_checknumber(L, i))));
          lua.lua_pushinteger(L, (c(1) << 16) | (c(2) << 8) | c(3)); return 1;
        },
        hsv: () => {
          let h = lauxlib.luaL_checknumber(L, 1) % 360; if (h < 0) h += 360;
          let s = lauxlib.luaL_optnumber(L, 2, 1), v = lauxlib.luaL_optnumber(L, 3, 1);
          s = Math.max(0, Math.min(1, s)); v = Math.max(0, Math.min(1, v));
          const cc = v * s, x = cc * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - cc;
          let r, g, b;
          if (h < 60) [r, g, b] = [cc, x, 0]; else if (h < 120) [r, g, b] = [x, cc, 0]; else if (h < 180) [r, g, b] = [0, cc, x];
          else if (h < 240) [r, g, b] = [0, x, cc]; else if (h < 300) [r, g, b] = [x, 0, cc]; else [r, g, b] = [cc, 0, x];
          lua.lua_pushinteger(L, (lround((r + m) * 255) << 16) | (lround((g + m) * 255) << 8) | lround((b + m) * 255)); return 1;
        },
        mix: () => {
          const a = color(1), b = color(2); let f = lauxlib.luaL_checknumber(L, 3); f = Math.max(0, Math.min(1, f));
          const ch = (sh) => lround(((a >> sh) & 255) * (1 - f) + ((b >> sh) & 255) * f) << sh;
          lua.lua_pushinteger(L, ch(16) | ch(8) | ch(0)); return 1;
        },
        image: () => {
          const name = lauxlib.luaL_checkstring(L, 1); const nm = fengari.to_jsstring(name);
          const x = ivalOr(2, 0), y = ivalOr(3, 0);
          const im = E.images.find((i) => i.name === nm);
          if (im) for (let yy = 0; yy < im.h; yy++) for (let xx = 0; xx < im.w; xx++) {
            const i = yy * im.w + xx;
            if (im.alpha && !im.alpha[i]) continue;
            const p = im.px[i];
            E.set(x + xx, y + yy, ((((p >> 11) & 31) * 255 / 31) << 16) | ((((p >> 5) & 63) * 255 / 63) << 8) | ((p & 31) * 255 / 31));
          }
          lua.lua_pushboolean(L, Boolean(im)); return 1;
        },
        sprite: () => {
          lauxlib.luaL_checktype(L, 1, lua.LUA_TTABLE); lauxlib.luaL_checktype(L, 2, lua.LUA_TTABLE);
          const x = ival(3), y = ival(4), flip = lua.lua_toboolean(L, 5);
          let sc = ivalOr(6, 1); sc = Math.max(1, Math.min(8, sc));
          const cache = {};
          const n = lua.lua_rawlen(L, 1);
          for (let row = 0; row < n; row++) {
            lua.lua_rawgeti(L, 1, row + 1);
            const s = lua.lua_isstring(L, -1) ? lua.lua_tojsstring(L, -1) : "";
            for (let col = 0; col < s.length; col++) {
              const ch = s[col];
              if (ch === "." || ch === " ") continue;
              if (!(ch in cache)) {
                lua.lua_getfield(L, 2, S(ch));
                cache[ch] = (lua.lua_isinteger(L, -1) || lua.lua_type(L, -1) === lua.LUA_TSTRING) ? color(-1) : null;
                lua.lua_pop(L, 1);
              }
              if (cache[ch] === null) continue;
              const cx = flip ? s.length - 1 - col : col;
              E.fillRect(x + cx * sc, y + row * sc, sc, sc, cache[ch]);
            }
            lua.lua_pop(L, 1);
          }
          return 0;
        },
        now: () => {
          const c = E.env.clock || localClock(new Date());
          lua.lua_createtable(L, 0, 9);
          for (const [k, v] of [["year", c.year], ["month", c.month], ["day", c.day], ["wday", c.wday], ["hour", c.hour], ["min", c.min], ["sec", c.sec], ["ms", c.ms]]) {
            lua.lua_pushinteger(L, v); lua.lua_setfield(L, -2, S(k));
          }
          lua.lua_pushboolean(L, true); lua.lua_setfield(L, -2, S("valid"));
          return 1;
        },
        weather: () => {
          const w = E.env.weather;
          if (!w) { lua.lua_pushnil(L); return 1; }
          lua.lua_createtable(L, 0, 7);
          for (const k of ["temp", "hi", "lo"]) { lua.lua_pushnumber(L, w[k]); lua.lua_setfield(L, -2, S(k)); }
          lua.lua_pushinteger(L, w.code); lua.lua_setfield(L, -2, S("code"));
          lua.lua_pushstring(L, S(w.desc || "")); lua.lua_setfield(L, -2, S("desc"));
          lua.lua_pushboolean(L, w.day !== false); lua.lua_setfield(L, -2, S("day"));
          lua.lua_pushstring(L, S(w.unit || "F")); lua.lua_setfield(L, -2, S("unit"));
          return 1;
        },
        tilt: () => { for (const v of E.env.tilt) lua.lua_pushnumber(L, v); return 3; },
        print: () => 0,
      };
      for (const [name, fn] of Object.entries(fns)) lua.lua_register(L, S(name), fn);
    }
  }

  function Buffer_bytes(s) { return typeof s === "string" ? Array.from(s, (c) => c.charCodeAt(0) & 255) : Array.from(s); }
  function friendly(msg) {
    let s = String(msg || "unknown error").split('[string "program"]:').join("line ");
    if (s.length > 120) s = s.slice(0, 117) + "...";
    return s;
  }
  function localClock(d) {
    return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), wday: d.getDay(), hour: d.getHours(), min: d.getMinutes(), sec: d.getSeconds(), ms: d.getMilliseconds() };
  }

  /**
   * Test-runs a program: setup(), then `seconds` of frames at 30 fps, pressing
   * each controller button once along the way if the program listens for them.
   * Returns { ok, error, frames, avgWork, peakWork, inputs } (work = Lua instructions per frame).
   */
  function testRun(src, paramsLua = "{}", { seconds = 4, images = [], env } = {}) {
    const e = new Engine();
    if (env) Object.assign(e.env, env);
    let frames = 0, peak = 0, sum = 0, lit = 0;
    try {
      e.start(src, paramsLua, images);
      const presses = e.hasButton ? ["right", "a", "up", "left", "b", "down"] : [];
      for (let ms = 0; ms < seconds * 1000; ms += 33) {
        const k = Math.floor(ms / 400);
        if (presses[k] && ms % 400 < 33) { e.button(presses[k], true); e.button(presses[k], false); }
        e.frame(ms);
        frames++; sum += e.lastWork; peak = Math.max(peak, e.lastWork);
        if (!lit) for (let i = 0; i < e.buf.length; i++) if (e.buf[i]) { lit = 1; break; }
      }
      return { ok: true, frames, avgWork: Math.round(sum / frames), peakWork: peak, inputs: e.hasButton, lit: Boolean(lit), engine: e };
    } catch (err) {
      return { ok: false, error: err.message, frames };
    }
  }

  return { Engine, testRun, W, H };
});
