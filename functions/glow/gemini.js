// "Create with Gemini" for the Glow sign: Gemini writes a small Lua program,
// the cloud test-runs it on the same engine the app previews with (engine.js),
// and any crash or slowness is sent back to Gemini to fix before saving.
const { generateWithGemini, extractJson } = require("../lib/animations");
const { testRun } = require("./engine");
const { builtins } = require("./catalog");

const API = `Canvas: W = 64, H = 32 (x 0..63, y 0..31, top-left origin). Colors are integers 0xRRGGBB (or "#rrggbb").
Callbacks you define:
  setup()                  optional, once at start
  draw(t)                  REQUIRED, called ~30 times a second; t = seconds since start (use differences of t for motion)
  button(name, down)       optional; name is "up" "down" "left" "right" "a" "b" (phone controller; the sign's two buttons are "a" and "b")
Drawing (the screen is NOT cleared for you; call clear() each frame unless you want trails):
  clear([c])  pixel(x,y,c)  getpixel(x,y)  rect(x,y,w,h,c)  fillrect(x,y,w,h,c)  line(x0,y0,x1,y1,c)
  circle(x,y,r,c)  fillcircle(x,y,r,c)  triangle(x0,y0,x1,y1,x2,y2,c)  filltriangle(...)
  text(s,x,y,c[,font]) -> width   textwidth(s[,font])   (x,y = top-left)
     fonts: "tiny" 3x5 caps-friendly, "pico" 3x5 narrow, "normal" 5x7 (default), "big" 10x14, "digits" bold 7x14 numbers for clocks/scores
  sprite(rows, palette, x, y[, flip[, scale]])  rows = {"..rr..", ".rrrr."}, palette = {r = 0xff0000}; "." is transparent
  image(name, x, y)   draws an attached picture (if any)
Colors: rgb(r,g,b)  hsv(h 0-360, s 0-1, v 0-1)  mix(c1, c2, f)
World: now() -> {year,month,day,wday(0=Sun),hour,min,sec,ms}   weather() -> {temp,hi,lo,code,desc,day,unit} or nil
       tilt() -> x,y,z in g (sign upright = 0,1,0; lets programs react to tilting the sign)
P = table of settings for this program (may be empty). Standard Lua: math, string, table (no files/os). Integer division is //.`;

function examples() {
  const b = builtins();
  return ["fireworks", "snake"].map((id) => `-- Example: ${b[id].name}\n${b[id].src}`).join("\n\n");
}

const SYSTEM = () => `You write small, delightful programs for "Glow": a 64x32 RGB LED sign in a kid's room. The programs are Lua 5.3
and run on the sign at ~30 frames per second. A kid describes what she wants; you make it fun, colorful and polished.

${API}

Rules:
- Reply with ONLY a JSON object: {"name": short title (max 30 chars), "about": one friendly sentence, "src": the complete Lua program}.
- draw(t) must be fast: at most a few thousand Lua operations per frame on average (a full-screen per-pixel effect is the limit).
  Keep particle lists under ~200 items. Never loop forever. No print-debugging.
- Everything must read well on 64x32 LEDs: bold shapes, bright saturated colors (dark colors look off), 1-2 px details.
  Black (0x000000) is "off".
- Make it animated and alive, never a static picture. If it's a game, make it playable with the phone controller
  ("up" "down" "left" "right" "a" "b") AND make it play itself (attract mode) when nobody has pressed a button for a few seconds.
- Keep text short (the screen is 64 px wide; "big" font letters are 12 px wide, "tiny" 4 px).
- Use only the functions listed above plus standard Lua.

${examples()}`;

function parseAnswer(text) {
  const j = extractJson(text);
  const src = String(j.src || "");
  if (!src.trim()) throw new Error("there's no Lua program in \"src\"");
  if (src.length > 24000) throw new Error("the program is too long; keep it under 24,000 characters");
  const run = testRun(src, "{}", { seconds: 4, env: { weather: { temp: 41, hi: 45, lo: 33, code: 3, desc: "Cloudy", day: true } } });
  if (!run.ok) throw new Error(`the program crashed when I ran it: ${run.error}`);
  if (run.avgWork > 250000) throw new Error(`the program is too slow for the sign (about ${Math.round(run.avgWork / 1000)}k Lua steps per frame; keep it under 150k)`);
  if (!run.lit) throw new Error("the program runs but never lights up any pixels");
  return {
    name: String(j.name || "My program").replace(/[^\x20-\x7E]/g, "").trim().slice(0, 30) || "My program",
    about: String(j.about || "").replace(/[^\x20-\x7E]/g, "").trim().slice(0, 140),
    src,
  };
}

/** prompt: what she asked for. base: an existing program to change ("make it faster"). */
function generateProgram(prompt, { base = null, ...opts } = {}) {
  let request = String(prompt || "").trim().slice(0, 600);
  if (base) request = `Here is the current program:\n\`\`\`lua\n${base}\n\`\`\`\nChange it like this: ${request}\nReply with the whole updated program.`;
  return generateWithGemini(request, { ...opts, system: SYSTEM(), parse: parseAnswer, attempts: 3, maxPrompt: 30000 });
}

module.exports = { generateProgram, parseAnswer, API, SYSTEM };
