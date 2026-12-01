// Glow (the programmable second sign): engine, built-in programs, cloud endpoints.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { call } = require("./helpers");
const glowStore = require("../glow/store");
const catalog = require("../glow/catalog");
const { testRun, Engine } = require("../glow/engine");

process.env.GLOW_APP_PIN = "sparkly unicorn";
const { glow, glowapp } = require("../index.js");
const PIN = { "x-glow-pin": "sparkly unicorn" };
const api = (p, body) => call(glowapp, { method: body ? "POST" : "GET", path: "/api/" + p, headers: PIN, body });

test("every built-in program runs, lights up, and stays fast enough for the sign", () => {
  for (const b of Object.values(catalog.builtins())) {
    const r = testRun(b.src, catalog.toLua(b.defaults), { seconds: 2, env: { weather: { temp: 50, hi: 55, lo: 40, code: 61, desc: "Rain" } } });
    assert.ok(r.ok, `${b.id}: ${r.error}`);
    if (b.id !== "picture") assert.ok(r.lit, `${b.id} never lights a pixel`);
    assert.ok(r.avgWork < 150000, `${b.id} is too slow (${r.avgWork})`);
    assert.ok(b.name && (b.about || b.hidden), `${b.id} needs a name and about line`);
  }
});

test("the firmware's built-in programs match functions/glow/programs", () => {
  const { header } = require("../../tools/glowsim/embed.js");
  const onDisk = fs.readFileSync(path.join(__dirname, "../../firmware/glow/builtin_programs.h"), "utf8");
  assert.strictEqual(onDisk, header(), "run: node tools/glowsim/embed.js");
});

test("engine: drawing API basics, fonts and errors", () => {
  const e = new Engine();
  e.start(`function draw(t) clear(0x000010); pixel(1, 1, 0xff0000); fillrect(10, 10, 3, 2, "#00ff00")
    local w = text("12", 20, 0, 0xffffff, "digits"); assert(w == 13, "digits width " .. w)
    assert(textwidth("AB") == 12 and textwidth("AB", "big") == 24 and textwidth("AB", "tiny") == 8)
    sprite({"r.r"}, {r = 0x0000ff}, 40, 20, false, 2) end`, "{}");
  e.frame(0);
  assert.strictEqual(e.buf[1 * 64 + 1], 0xff0000);
  assert.strictEqual(e.buf[11 * 64 + 12], 0x00ff00);
  assert.strictEqual(e.buf[0], 0x000010);
  assert.strictEqual(e.buf[20 * 64 + 40], 0x0000ff);
  assert.strictEqual(e.buf[20 * 64 + 42], 0x000010, "sprite '.' is transparent");
  assert.deepStrictEqual(testRun("function draw(t) local x = nil; x.y = 1 end").error, "line 1: attempt to index a nil value (local 'x')");
  assert.match(testRun("function draw(t) while true do end end").error, /too long/);
  assert.match(testRun("x = 1").error, /draw/);
  assert.match(testRun("function draw(t) os.exit() end").error, /os/);   // no OS access
  const p = testRun("function draw(t) clear(); text(P.word, 0, 0, P.color) end", catalog.toLua({ word: 'say "hi"', color: 0xff00ff }));
  assert.ok(p.ok && p.lit);
});

test("the sign checks in and gets brightness, its clock zone, and what to play", async () => {
  glowStore.setStore(glowStore.memoryStore());
  let r = await call(glow, { path: "/sign", query: { fw: 3, h: 150000 } });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.tz, "EST5EDT,M3.2.0,M11.1.0");
  assert.strictEqual(r.body.p.id, "b:clock");
  assert.ok(r.body.b > 0);
  assert.strictEqual(r.body.ctl, 0);

  r = await call(glow, { path: "/program", query: { id: "b:clock" } });
  assert.match(r.body.src, /function draw/);
  assert.match(r.body.params, /color = /);
  assert.strictEqual((await call(glow, { path: "/program", query: { id: "b:nope" } })).status, 404);
});

test("app: play a built-in with its own settings; the sign sees a new version", async () => {
  glowStore.setStore(glowStore.memoryStore());
  assert.strictEqual((await call(glowapp, { path: "/api/state", headers: { "x-glow-pin": "nope" } })).status, 401);
  const st = (await api("state")).body;
  assert.ok(st.builtins.some((b) => b.id === "b:sand"));
  assert.ok(!st.builtins.some((b) => b.id === "b:boot"), "the boot screen is hidden");

  await api("play", { id: "b:message" });
  const v1 = (await call(glow, { path: "/sign" })).body.p;
  assert.strictEqual(v1.id, "b:message");
  await api("builtin", { program: "message", params: { text: "Hi Mom!", rainbow: false, bogus: 1 } });
  const v2 = (await call(glow, { path: "/sign" })).body.p;
  assert.notStrictEqual(v2.v, v1.v, "changing settings of what's playing makes the sign reload it");
  const prog = (await call(glow, { path: "/program", query: { id: "b:message" } })).body;
  assert.match(prog.params, /text = "Hi Mom!"/);
  assert.doesNotMatch(prog.params, /bogus/);
  assert.strictEqual((await api("play", { id: "b:nope" })).status, 400);
});

test("app: save a custom program (checked first) and a photo; play them in a rotation", async () => {
  glowStore.setStore(glowStore.memoryStore());
  let r = await api("items/create", { name: "Broken", src: "function draw(t) nope() end" });
  assert.strictEqual(r.status, 400);
  assert.match(r.body.error, /nope/);

  r = await api("items/create", { name: "Dot", src: "function draw(t) clear(); pixel(t * 10 % 64, 5, 0xffffff) end", play: true });
  assert.strictEqual(r.status, 200);
  const dot = r.body.item.id;
  assert.strictEqual((await call(glow, { path: "/sign" })).body.p.id, dot);

  const px = Buffer.alloc(64 * 32 * 2, 0xff).toString("base64");
  r = await api("items/create", { name: "Our cat", program: "picture", params: { sparkle: true }, images: [{ n: "main", w: 64, h: 32, px }] });
  assert.strictEqual(r.status, 200);
  const photo = r.body.item.id;
  const prog = (await call(glow, { path: "/program", query: { id: photo } })).body;
  assert.match(prog.src, /image\(/);
  assert.strictEqual(prog.img[0].w, 64);
  assert.match(prog.params, /sparkle = true/);
  assert.strictEqual((await api("items/create", { program: "picture", images: [{ w: 64, h: 32, px: "AAAA" }] })).status, 400);

  await api("playlist", { ids: [dot, photo, "b:clock"], every: 10 });
  const seen = new Set();
  const realNow = Date.now;
  try {
    for (let i = 0; i < 3; i++) {
      Date.now = () => realNow() + i * 10000;
      seen.add((await call(glow, { path: "/sign" })).body.p.id);
    }
  } finally { Date.now = realNow; }
  assert.strictEqual(seen.size, 3, "the rotation moves through all three");

  await api("items/delete", { id: dot });
  const st = (await api("state")).body;
  assert.deepStrictEqual(st.playing.list, [photo, "b:clock"]);
});

test("game controller: presses from the phone reach the sign through the long poll", async () => {
  glowStore.setStore(glowStore.memoryStore());
  await api("controller", { on: true });
  assert.strictEqual((await call(glow, { path: "/sign" })).body.ctl, 1);
  let r = await call(glow, { path: "/input" });
  const since = r.body.seq;
  const waiting = call(glow, { path: "/input", query: { since, wait: 3000 } });
  await new Promise((ok) => setTimeout(ok, 50));
  await api("input", { name: "left", down: true });
  r = await waiting;
  assert.deepStrictEqual(r.body.ev, [["left", 1]]);
  assert.strictEqual((await api("input", { name: "jump" })).status, 400);
  await api("controller", { on: false });
  assert.strictEqual((await call(glow, { path: "/sign" })).body.ctl, 0);
});

test("sign errors show up in the app", async () => {
  glowStore.setStore(glowStore.memoryStore());
  await call(glow, { path: "/sign", query: { fw: 4, err: "line 3: oops", on: "item7" } });
  await new Promise((ok) => setTimeout(ok, 20));
  const d = (await api("state")).body.device;
  assert.strictEqual(d.err, "line 3: oops");
  assert.strictEqual(d.fw, 4);
});

test("Gemini: programs are test-run; crashes go back to Gemini to fix", async () => {
  const { generateProgram } = require("../glow/gemini");
  const answers = [
    { name: "Oops", src: "function draw(t) undefinedThing() end" },
    { name: "Rainbow", about: "Colors!", src: "function draw(t) clear(hsv(t * 90, 1, 1)) end" },
  ];
  const sent = [];
  const fetchImpl = async (url, opts) => {
    sent.push(JSON.parse(opts.body));
    const a = answers.shift();
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(a) }] } }] }) };
  };
  const made = await generateProgram("a rainbow", { apiKey: "k", fetchImpl });
  assert.strictEqual(made.name, "Rainbow");
  assert.match(sent[1].contents.at(-1).parts[0].text, /crashed.*undefinedThing/);
  assert.match(sent[0].systemInstruction.parts[0].text, /filltriangle/);
});

test("app: Gemini creations are saved; settings and places", async () => {
  glowStore.setStore(glowStore.memoryStore());
  const { appRoute } = require("../glow/api");
  const fake = async () => ({ name: "Bubbles", about: "Bubbles float up", src: "function draw(t) clear(); fillcircle(32, 16, 5, 0x66ccff) end" });
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() {} };
  await appRoute("/api/generate", { method: "POST", body: { prompt: "bubbles" } }, res, { generateProgram: fake });
  assert.strictEqual(res.body.item.name, "Bubbles");
  assert.strictEqual((await api("state")).body.items[0].name, "Bubbles");

  let r = await api("settings", { brightness: { day: 300, night: 0 }, tz: "America/Chicago", units: "C", flipTilt: true,
    location: { name: "Home", lat: 40.7, lon: -73.9, tz: "America/New_York" } });
  assert.strictEqual(r.body.brightness.day, 255);
  assert.strictEqual(r.body.tz, "America/New_York", "a picked place sets its time zone");
  assert.strictEqual(r.body.units, "C");
  assert.strictEqual((await api("settings", { tz: "Mars/Olympus" })).status, 400);
  const sign = (await call(glow, { path: "/sign" })).body;
  assert.strictEqual(sign.ft, 1);
});

test("the Glow app page is served with the engine, fonts and Lua bundled", async () => {
  const page = await call(glowapp, { path: "/" });
  assert.strictEqual(page.status, 200);
  assert.match(page.body, /GlowEngine/);
  assert.match(page.body, /window\.GLOW_FONTS = \{/);
  const lua = await call(glowapp, { path: "/fengari.js" });
  assert.strictEqual(lua.status, 200);
  assert.ok(String(lua.body).length > 100000);
});
