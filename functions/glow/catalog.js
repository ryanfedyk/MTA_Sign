// The built-in programs (functions/glow/programs/*.lua). Each file starts with
//   -- name: Clock
//   -- about: one line for the app
//   -- params: {color = 0x66ccff, rainbow = false}    (Lua table: the defaults)
// The app builds its settings controls from the defaults' types.
const fs = require("fs");
const path = require("path");
const { lua, lauxlib, lualib, to_luastring: S } = require("fengari");

const DIR = path.join(__dirname, "programs");
const HIDDEN = new Set(["boot"]);   // the sign's own screen

/** Evaluates a Lua table literal (from our own files) to a plain JS object. */
function luaTableToJs(literal) {
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);
  if (lauxlib.luaL_dostring(L, S("return " + literal)) !== lua.LUA_OK) throw new Error(lua.lua_tojsstring(L, -1));
  const read = (i) => {
    const t = lua.lua_type(L, i);
    if (t === lua.LUA_TBOOLEAN) return lua.lua_toboolean(L, i);
    if (t === lua.LUA_TNUMBER) return lua.lua_tonumber(L, i);
    if (t === lua.LUA_TSTRING) return lua.lua_tojsstring(L, i);
    if (t !== lua.LUA_TTABLE) return null;
    const out = {};
    lua.lua_pushnil(L);
    while (lua.lua_next(L, i < 0 ? i - 1 : i)) {
      const k = lua.lua_type(L, -2) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, -2) : String(lua.lua_tonumber(L, -2));
      out[k] = read(-1);
      lua.lua_pop(L, 1);
    }
    return out;
  };
  return read(-1);
}

/** JS value -> Lua literal (only plain data). */
function toLua(v) {
  if (v === null || v === undefined) return "nil";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return Number.isFinite(v) ? (Number.isInteger(v) ? String(v) : String(Number(v.toFixed(6)))) : "0";
  if (typeof v === "string") {
    // keep to printable ASCII (the sign's fonts), escape for Lua
    const clean = v.normalize("NFKD").replace(/[^\x20-\x7E]/g, "").slice(0, 200);
    return '"' + clean.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
  }
  if (Array.isArray(v)) return "{" + v.map(toLua).join(", ") + "}";
  if (typeof v === "object") {
    return "{" + Object.entries(v).map(([k, x]) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? k : `[${toLua(k)}]`) + " = " + toLua(x)).join(", ") + "}";
  }
  return "nil";
}

function header(src) {
  const get = (k) => (new RegExp(`^-- ${k}:\\s*(.*)$`, "m").exec(src) || [, ""])[1].trim();
  return { name: get("name"), about: get("about"), params: get("params") || "{}" };
}

let cache = null;
function builtins() {
  if (cache) return cache;
  cache = {};
  for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith(".lua")).sort()) {
    const id = f.replace(/\.lua$/, "");
    const src = fs.readFileSync(path.join(DIR, f), "utf8");
    const h = header(src);
    cache[id] = { id, name: h.name || id, about: h.about, src, defaults: luaTableToJs(h.params) || {}, hidden: HIDDEN.has(id) };
  }
  return cache;
}

/** Keeps only settings the program knows, with the same types as its defaults. */
function cleanParams(defaults, given) {
  const out = {};
  for (const [k, d] of Object.entries(defaults || {})) {
    const v = given ? given[k] : undefined;
    if (v === undefined || v === null) { out[k] = d; continue; }
    if (typeof d === "boolean") out[k] = Boolean(v);
    else if (typeof d === "number") out[k] = Number.isFinite(Number(v)) ? Number(v) : d;
    else if (typeof d === "string") out[k] = String(v).slice(0, 200);
    else out[k] = d;
  }
  return out;
}

module.exports = { builtins, toLua, luaTableToJs, cleanParams, header };
