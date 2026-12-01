// Glow's settings and creations, in Firestore (separate from the MTA sign):
//   glow/config     settings, what's playing, last check-in from the sign
//   glow/input      recent controller button presses (for games)
//   glowItems/*     her creations: drawings, photos, Gemini programs, customized built-ins
// memoryStore() is the same thing in memory, for tests.

const DEFAULTS = Object.freeze({
  brightness: { day: 40, night: 12, nightStart: 20, nightEnd: 7 },   // 0-255; night 0 = screen off
  tz: "America/New_York",
  units: "F",
  location: null,                 // { name, lat, lon }
  flipTilt: false,
  playing: { mode: "one", id: "b:clock", list: [], every: 60, v: 1 },
  builtinParams: {},              // { clock: { color: ... } }
  controller: { until: 0 },
  device: null,
});

function withDefaults(d = {}) {
  return {
    brightness: { ...DEFAULTS.brightness, ...(d.brightness || {}) },
    tz: d.tz || DEFAULTS.tz,
    units: d.units === "C" ? "C" : "F",
    location: d.location || null,
    flipTilt: Boolean(d.flipTilt),
    playing: { ...DEFAULTS.playing, ...(d.playing || {}), list: (d.playing && Array.isArray(d.playing.list)) ? d.playing.list : [] },
    builtinParams: d.builtinParams || {},
    controller: { ...DEFAULTS.controller, ...(d.controller || {}) },
    device: d.device || null,
  };
}

// Firestore can't hold nested arrays: images/params are stored as JSON text.
function toDoc(it) {
  const d = {};
  for (const k of ["name", "program", "src", "prompt", "about", "createdAt", "updatedAt"]) if (it[k] !== undefined) d[k] = it[k];
  if (it.params !== undefined) d.paramsJson = JSON.stringify(it.params || {});
  if (it.images !== undefined) d.imagesJson = JSON.stringify(it.images || []);
  return d;
}
function fromDoc(id, d) {
  return { id, name: d.name || "Untitled", program: d.program || null, src: d.src || null, prompt: d.prompt || "", about: d.about || "",
    params: d.paramsJson ? JSON.parse(d.paramsJson) : {}, images: d.imagesJson ? JSON.parse(d.imagesJson) : [],
    createdAt: d.createdAt || 0, updatedAt: d.updatedAt || 0 };
}

function firestoreStore() {
  const { initializeApp, getApps } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  if (!getApps().length) initializeApp();
  const db = getFirestore();
  const cfg = db.doc("glow/config"), input = db.doc("glow/input"), items = db.collection("glowItems");
  return {
    async get() { const s = await cfg.get(); return withDefaults(s.exists ? s.data() : {}); },
    async update(patch) { await cfg.set(patch, { merge: true }); },
    async listItems() { return (await items.orderBy("createdAt", "desc").limit(100).get()).docs.map((d) => fromDoc(d.id, d.data())); },
    async getItem(id) { const s = await items.doc(id).get(); return s.exists ? fromDoc(s.id, s.data()) : null; },
    async addItem(it) { return (await items.add(toDoc(it))).id; },
    async updateItem(id, patch) { await items.doc(id).set(toDoc(patch), { merge: true }); },
    async deleteItem(id) { await items.doc(id).delete(); },
    // ---- controller presses ----
    async pushInput(name, down) {
      return db.runTransaction(async (tx) => {
        const s = await tx.get(input);
        const d = s.exists ? s.data() : { seq: 0, ev: [] };
        const seq = (d.seq || 0) + 1;
        const ev = [...(d.ev || []).slice(-39), { s: seq, n: name, d: down ? 1 : 0 }];
        tx.set(input, { seq, ev });
        return seq;
      });
    },
    async getInput() { const s = await input.get(); return s.exists ? s.data() : { seq: 0, ev: [] }; },
    // Resolves when glow/input changes (or after timeoutMs) -- for the sign's long poll.
    waitInput(since, timeoutMs) {
      return new Promise((resolve) => {
        let done = false, unsub = () => {};
        const finish = (v) => { if (done) return; done = true; clearTimeout(t); unsub(); resolve(v); };
        const t = setTimeout(() => finish(null), timeoutMs);
        unsub = input.onSnapshot((s) => { const d = s.exists ? s.data() : null; if (d && d.seq > since) finish(d); }, () => finish(null));
      });
    },
  };
}

function memoryStore(initial = {}) {
  let data = JSON.parse(JSON.stringify(initial));
  const items = {};
  let n = 0, inp = { seq: 0, ev: [] };
  const waiters = new Set();
  const merge = (a, b) => {
    for (const [k, v] of Object.entries(b)) a[k] = v && typeof v === "object" && !Array.isArray(v) ? merge(a[k] && typeof a[k] === "object" ? a[k] : {}, v) : v;
    return a;
  };
  return {
    async get() { return withDefaults(JSON.parse(JSON.stringify(data))); },
    async update(patch) { merge(data, JSON.parse(JSON.stringify(patch))); },
    async listItems() { return Object.entries(items).map(([id, d]) => fromDoc(id, d)).sort((a, b) => b.createdAt - a.createdAt); },
    async getItem(id) { return items[id] ? fromDoc(id, items[id]) : null; },
    async addItem(it) { const id = "item" + ++n; items[id] = toDoc(it); return id; },
    async updateItem(id, patch) { items[id] = { ...(items[id] || {}), ...toDoc(patch) }; },
    async deleteItem(id) { delete items[id]; },
    async pushInput(name, down) {
      const seq = inp.seq + 1;
      inp = { seq, ev: [...inp.ev.slice(-39), { s: seq, n: name, d: down ? 1 : 0 }] };
      for (const w of waiters) w(inp);
      return seq;
    },
    async getInput() { return inp; },
    waitInput(since, timeoutMs) {
      return new Promise((resolve) => {
        if (inp.seq > since) return resolve(inp);
        const w = (d) => { if (d.seq > since) { waiters.delete(w); clearTimeout(t); resolve(d); } };
        const t = setTimeout(() => { waiters.delete(w); resolve(null); }, timeoutMs);
        waiters.add(w);
      });
    },
    _data: () => data,
  };
}

let current = null;
const getStore = () => (current ||= firestoreStore());
const setStore = (s) => { current = s; };

module.exports = { DEFAULTS, withDefaults, firestoreStore, memoryStore, getStore, setStore };
