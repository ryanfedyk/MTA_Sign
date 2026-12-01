// Cloud endpoints for the Glow sign and its app.
//
//   /glow/sign      the sign checks in every ~4 s: brightness, clock zone, weather,
//                   what to play (id + version), whether the game controller is open
//   /glow/program   the program to play: Lua source, settings, pictures
//   /glow/input     controller button presses (the sign waits here while a game is open)
//   /glowapp        the Glow phone app and its JSON API (passphrase: GLOW_APP_PIN)
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { getStore } = require("./store");
const catalog = require("./catalog");
const weather = require("./weather");
const { testRun } = require("./engine");

const CONTROLLER_MS = 45000;          // the app's controller page re-announces itself every 20 s
const MAX_IMAGE_PIXELS = 64 * 32 * 3; // a full-screen picture or a few sprites per item

const hash = (s) => crypto.createHash("sha1").update(s).digest().readUInt32BE(0) % 1e9;

// ---------------------------------------------------------------------------
// What's playing
// ---------------------------------------------------------------------------
/** Id of the program the sign should play right now. */
function currentId(cfg, nowMs = Date.now()) {
  const p = cfg.playing;
  if (p.mode === "list" && p.list.length) {
    const every = Math.max(10, Number(p.every) || 60);
    return p.list[Math.floor(nowMs / 1000 / every) % p.list.length];
  }
  return p.id || "b:clock";
}

/** Everything the sign needs to run one program. */
async function resolveProgram(id, cfg, store) {
  const b = catalog.builtins();
  if (id.startsWith("b:")) {
    const def = b[id.slice(2)];
    if (!def) return null;
    const params = catalog.cleanParams(def.defaults, cfg.builtinParams[def.id]);
    return { id, name: def.name, src: def.src, params, images: [] };
  }
  const it = await store.getItem(id);
  if (!it) return null;
  const def = it.program ? b[it.program] : null;
  const src = def ? def.src : it.src;
  if (!src) return null;
  const params = def ? catalog.cleanParams(def.defaults, it.params) : (it.params || {});
  return { id, name: it.name, src, params, images: it.images || [] };
}

function deviceProgram(p) {
  return {
    id: p.id,
    src: p.src,
    params: catalog.toLua(p.params),
    img: (p.images || []).map((im) => ({ n: im.n || "main", w: im.w, h: im.h, px: im.px, ...(im.a ? { a: im.a } : {}) })),
  };
}

function brightnessNow(cfg, date = new Date()) {
  const h = weather.localHour(cfg.tz, date);
  const { day, night, nightStart, nightEnd } = cfg.brightness;
  const isNight = nightStart > nightEnd ? (h >= nightStart || h < nightEnd) : (h >= nightStart && h < nightEnd);
  return Math.max(0, Math.min(255, Math.round(isNight ? night : day)));
}

// ---------------------------------------------------------------------------
// Sign endpoints
// ---------------------------------------------------------------------------
let lastTouch = 0;

async function signRoute(route, req, res, { fetchImpl = fetch } = {}) {
  const store = getStore();
  res.set("Cache-Control", "no-store");
  const cfg = await store.get();
  const q = req.query || {};

  if (route === "/sign") {
    const num = (v) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) ? n : null; };
    const err = q.err ? String(q.err).slice(0, 160) : null;
    // Only the sign itself (which sends its firmware version) counts as a check-in.
    if (q.fw !== undefined && (err || Date.now() - lastTouch > 60000)) {
      lastTouch = Date.now();
      const device = { lastSeen: Date.now(), fw: num(q.fw), heap: num(q.h), psram: num(q.ps) };
      if (err) Object.assign(device, { err, errOn: String(q.on || "").slice(0, 60), errAt: Date.now() });
      store.update({ device }).catch((e) => console.error("glow touch:", e.message));
    }
    const id = currentId(cfg);
    const v = cfg.playing.mode === "list" ? hash(`${cfg.playing.v}:${id}`) : cfg.playing.v;
    const out = {
      b: brightnessNow(cfg),
      tz: weather.posixTz(cfg.tz),
      p: { id, v: Number(v) % 1e9 },
      ctl: cfg.controller.until > Date.now() ? 1 : 0,
      ft: cfg.flipTilt ? 1 : 0,
    };
    const w = await weather.current(cfg.location, cfg.units, fetchImpl);
    if (w) out.w = w;
    return res.json(out);
  }

  if (route === "/program") {
    const p = await resolveProgram(String(q.id || ""), cfg, store);
    if (!p) return res.status(404).json({ error: "no such program" });
    return res.json(deviceProgram(p));
  }

  if (route === "/input") {
    // Long poll: answer as soon as there are presses newer than `since` (or after ~20 s).
    let d = await store.getInput();
    if (q.since === undefined || q.since === "") return res.json({ seq: d.seq || 0, ev: [] });   // first call: start from now
    const since = Number.parseInt(q.since, 10) || 0;
    if (!(d.seq > since)) d = (await store.waitInput(since, Number(q.wait) || 20000)) || d;
    const ev = (d.ev || []).filter((e) => e.s > since).map((e) => [e.n, e.d]);
    return res.json({ seq: d.seq || since, ev });
  }
  return res.status(404).json({ error: "not found" });
}

// ---------------------------------------------------------------------------
// App API
// ---------------------------------------------------------------------------
function cleanImages(list) {
  if (!Array.isArray(list)) return [];
  let pixels = 0;
  return list.slice(0, 4).map((im, i) => {
    const w = Math.round(Number(im.w)), h = Math.round(Number(im.h));
    if (!(w > 0 && h > 0 && w <= 64 && h <= 64)) throw new Error("pictures can be at most 64x64");
    pixels += w * h;
    if (pixels > MAX_IMAGE_PIXELS) throw new Error("too many pictures in one creation");
    const px = Buffer.from(String(im.px || ""), "base64");
    if (px.length !== w * h * 2) throw new Error("picture data doesn't match its size");
    const out = { n: String(im.n || (i ? "img" + i : "main")).replace(/[^A-Za-z0-9_]/g, "").slice(0, 16) || "main", w, h, px: px.toString("base64") };
    if (im.a) {
      const a = Buffer.from(String(im.a), "base64");
      if (a.length !== Math.ceil((w * h) / 8)) throw new Error("picture transparency doesn't match its size");
      out.a = a.toString("base64");
    }
    return out;
  });
}

function cleanName(s, d = "Untitled") { return String(s || "").replace(/[^\x20-\x7E]/g, "").trim().slice(0, 40) || d; }

function catalogView() {
  return Object.values(catalog.builtins()).filter((b) => !b.hidden)
    .map((b) => ({ id: "b:" + b.id, program: b.id, name: b.name, about: b.about, defaults: b.defaults, src: b.src }));
}

async function appView(store) {
  const [cfg, items] = await Promise.all([store.get(), store.listItems()]);
  return {
    settings: { brightness: cfg.brightness, tz: cfg.tz, units: cfg.units, location: cfg.location, flipTilt: cfg.flipTilt },
    playing: { ...cfg.playing, now: currentId(cfg) },
    builtinParams: cfg.builtinParams,
    device: cfg.device ? { ...cfg.device, secondsAgo: Math.round((Date.now() - cfg.device.lastSeen) / 1000) } : null,
    items,
    builtins: catalogView(),
    timezones: weather.TIMEZONES,
    geminiReady: Boolean(process.env.GEMINI_API_KEY),
  };
}

async function exists(store, id) {
  if (id.startsWith("b:")) return Boolean(catalog.builtins()[id.slice(2)]);
  return Boolean(await store.getItem(id));
}

async function bumpIfPlaying(store, id) {
  const cfg = await store.get();
  const playingIt = cfg.playing.mode === "list" ? cfg.playing.list.includes(id) : cfg.playing.id === id;
  if (playingIt) await store.update({ playing: { v: Date.now() % 1e9 } });
}

async function appRoute(route, req, res, deps = {}) {
  const store = getStore();
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const bad = (msg) => res.status(400).json({ error: msg });

  if (req.method === "GET" && route === "/api/state") return res.json(await appView(store));

  if (req.method === "POST" && route === "/api/play") {
    const id = String(body.id || "");
    if (!(await exists(store, id))) return bad("Unknown program");
    await store.update({ playing: { mode: "one", id, v: Date.now() % 1e9 } });
    return res.json({ ok: true });
  }
  if (req.method === "POST" && route === "/api/playlist") {
    const ids = Array.isArray(body.ids) ? body.ids.map(String).slice(0, 30) : [];
    for (const id of ids) if (!(await exists(store, id))) return bad("Unknown program in the list");
    if (!ids.length) return bad("Pick at least one thing to play");
    const every = Math.max(10, Math.min(3600, Math.round(Number(body.every) || 60)));
    await store.update({ playing: { mode: "list", list: ids, every, v: Date.now() % 1e9 } });
    return res.json({ ok: true });
  }
  if (req.method === "POST" && route === "/api/builtin") {
    const def = catalog.builtins()[String(body.program || "")];
    if (!def) return bad("Unknown program");
    await store.update({ builtinParams: { [def.id]: catalog.cleanParams(def.defaults, body.params) } });
    await bumpIfPlaying(store, "b:" + def.id);
    return res.json({ ok: true });
  }

  // ---- creations ----
  if (req.method === "POST" && route === "/api/items/create") {
    const now = Date.now();
    let it;
    try {
      const program = body.program ? String(body.program) : null;
      const def = program ? catalog.builtins()[program] : null;
      if (program && !def) return bad("Unknown program");
      const src = def ? null : String(body.src || "");
      const params = def ? catalog.cleanParams(def.defaults, body.params) : (body.params && typeof body.params === "object" ? body.params : {});
      const images = cleanImages(body.images);
      if (!def) {
        if (!src.trim()) return bad("Missing program");
        const run = testRun(src, catalog.toLua(params), { seconds: 2, images: images.map(decodeImage) });
        if (!run.ok) return bad(`That program doesn't work yet: ${run.error}`);
      }
      it = { name: cleanName(body.name, def ? def.name : "My program"), program, src, params, images,
        prompt: String(body.prompt || "").slice(0, 600), about: String(body.about || "").slice(0, 140), createdAt: now, updatedAt: now };
    } catch (e) { return bad(e.message); }
    const id = await store.addItem(it);
    if (body.play) await store.update({ playing: { mode: "one", id, v: now % 1e9 } });
    return res.json({ ok: true, item: { ...it, id } });
  }
  if (req.method === "POST" && route === "/api/items/update") {
    const it = await store.getItem(String(body.id || ""));
    if (!it) return bad("Unknown creation");
    const patch = { updatedAt: Date.now() };
    if (body.name !== undefined) patch.name = cleanName(body.name, it.name);
    if (body.params !== undefined) {
      const def = it.program ? catalog.builtins()[it.program] : null;
      patch.params = def ? catalog.cleanParams(def.defaults, body.params) : body.params;
    }
    await store.updateItem(it.id, patch);
    await bumpIfPlaying(store, it.id);
    return res.json({ ok: true });
  }
  if (req.method === "POST" && route === "/api/items/delete") {
    const id = String(body.id || "");
    await store.deleteItem(id);
    const cfg = await store.get();
    if (cfg.playing.mode === "one" && cfg.playing.id === id) await store.update({ playing: { id: "b:clock", v: Date.now() % 1e9 } });
    if (cfg.playing.mode === "list" && cfg.playing.list.includes(id)) {
      const list = cfg.playing.list.filter((x) => x !== id);
      await store.update({ playing: list.length ? { list, v: Date.now() % 1e9 } : { mode: "one", id: "b:clock", list: [], v: Date.now() % 1e9 } });
    }
    return res.json({ ok: true });
  }

  // ---- Gemini ----
  if (req.method === "POST" && route === "/api/generate") {
    const prompt = String(body.prompt || "").trim();
    if (!prompt) return bad("Tell Gemini what to make");
    let base = null;
    if (body.base) {
      const p = await resolveProgram(String(body.base), await store.get(), store);
      base = p ? p.src : null;
    }
    let made;
    try {
      made = await (deps.generateProgram || require("./gemini").generateProgram)(prompt, {
        base, apiKey: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL || undefined,
      });
    } catch (e) {
      console.error("glow generate:", e.message);
      return res.status(e.status === 429 ? 429 : 422).json({ error: e.message });
    }
    const now = Date.now();
    const it = { name: made.name, about: made.about, program: null, src: made.src, params: {}, images: [], prompt: prompt.slice(0, 600), createdAt: now, updatedAt: now };
    const id = await store.addItem(it);
    return res.json({ ok: true, item: { ...it, id } });
  }

  // ---- settings ----
  if (req.method === "POST" && route === "/api/settings") {
    const patch = {};
    if (body.brightness) {
      patch.brightness = {};
      for (const k of ["day", "night"]) if (body.brightness[k] !== undefined) patch.brightness[k] = Math.max(0, Math.min(255, Math.round(Number(body.brightness[k]) || 0)));
      for (const k of ["nightStart", "nightEnd"]) if (body.brightness[k] !== undefined) patch.brightness[k] = Math.max(0, Math.min(23, Math.round(Number(body.brightness[k]) || 0)));
    }
    if (body.tz !== undefined) { if (!weather.TIMEZONES.includes(body.tz)) return bad("Unknown time zone"); patch.tz = body.tz; }
    if (body.units !== undefined) patch.units = body.units === "C" ? "C" : "F";
    if (body.flipTilt !== undefined) patch.flipTilt = Boolean(body.flipTilt);
    if (body.location !== undefined) {
      const l = body.location;
      if (l === null) patch.location = null;
      else if (Number.isFinite(Number(l.lat)) && Number.isFinite(Number(l.lon))) patch.location = { name: cleanName(l.name, "Home"), lat: Number(l.lat), lon: Number(l.lon) };
      else return bad("Bad location");
      if (l && weather.TIMEZONES.includes(l.tz)) patch.tz = l.tz;
    }
    await store.update(patch);
    return res.json({ ok: true, ...(await appView(store)).settings });
  }
  if (req.method === "GET" && route === "/api/places") {
    try { return res.json({ places: await weather.geocode(req.query.q || "", deps.fetchImpl) }); }
    catch (e) { return res.status(502).json({ error: "Couldn't search places right now" }); }
  }
  if (req.method === "GET" && route === "/api/weather") {
    const cfg = await store.get();
    return res.json({ weather: await weather.current(cfg.location, cfg.units, deps.fetchImpl) });
  }

  // ---- game controller ----
  if (req.method === "POST" && route === "/api/controller") {
    await store.update({ controller: { until: body.on === false ? 0 : Date.now() + CONTROLLER_MS } });
    return res.json({ ok: true });
  }
  if (req.method === "POST" && route === "/api/input") {
    const name = String(body.name || "");
    if (!["up", "down", "left", "right", "a", "b"].includes(name)) return bad("Unknown button");
    const seq = await store.pushInput(name, body.down !== false);
    return res.json({ ok: true, seq });
  }
  return res.status(404).json({ error: "Not found" });
}

function decodeImage(im) {
  const px = Buffer.from(im.px, "base64"), a = im.a ? Buffer.from(im.a, "base64") : null;
  const out = { name: im.n, w: im.w, h: im.h, px: new Uint16Array(im.w * im.h), alpha: a ? new Uint8Array(im.w * im.h) : null };
  for (let i = 0; i < im.w * im.h; i++) {
    out.px[i] = px[i * 2] | (px[i * 2 + 1] << 8);
    if (a) out.alpha[i] = (a[i >> 3] >> (i & 7)) & 1;
  }
  return out;
}

// The app page, with the engine, fonts and Lua (fengari) bundled in.
let appHtml = null;
function appPage() {
  if (appHtml) return appHtml;
  const read = (p) => fs.readFileSync(p, "utf8");
  appHtml = read(path.join(__dirname, "app.html"))
    .replace("/*GLOW_FONTS*/", () => "window.GLOW_FONTS = " + read(path.join(__dirname, "fonts.json")).trim() + ";")
    .replace("/*GLOW_ENGINE*/", () => read(path.join(__dirname, "engine.js")));
  return appHtml;
}
let fengariJs = null;
const fengariBundle = () => (fengariJs ||= fs.readFileSync(require.resolve("fengari-web/dist/fengari-web.js"), "utf8"));

module.exports = { signRoute, appRoute, appPage, fengariBundle, currentId, resolveProgram, deviceProgram, brightnessNow, decodeImage };
