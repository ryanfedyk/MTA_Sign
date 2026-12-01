// Extracts the sign's fonts so the app's live preview draws text exactly like
// the sign:   node tools/glowsim/fonts.js <Adafruit-GFX-Library dir>
//   -> functions/glow/fonts.json
//   classic: 5x7 glcdfont (5 column bytes per char, bit 0 = top row)
//   tiny / pico: Adafruit GFXfont (TomThumb, Picopixel)
//   digits: the bold clock digits from firmware/glow/glow_runtime.cpp
const fs = require("fs");
const path = require("path");
const gfx = process.argv[2];
if (!gfx) { console.error("usage: fonts.js <Adafruit-GFX-Library dir>"); process.exit(2); }
const nums = (s) => s.match(/0x[0-9A-Fa-f]+|\b\d+\b/g).map(Number);

const glcd = fs.readFileSync(path.join(gfx, "src/glcdfont.c"), "utf8");
const classic = glcd.slice(glcd.indexOf("{") + 1, glcd.indexOf("};")).replace(/\/\/.*$/gm, "").match(/0x[0-9A-Fa-f]+/g).map(Number);

function gfxFont(file) {
  const src = fs.readFileSync(path.join(gfx, "src/Fonts", file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const bm = src.slice(src.indexOf("Bitmaps[]"));
  const bitmap = nums(bm.slice(bm.indexOf("{") + 1, bm.indexOf("};")));
  const gl = src.slice(src.indexOf("Glyphs[]"));
  const glyphs = [...gl.slice(gl.indexOf("{") + 1, gl.indexOf("};")).matchAll(/\{([^}]*)\}/g)]
    .map((m) => m[1].split(",").map((x) => Number(x.trim())));
  const tail = src.slice(src.lastIndexOf("GFXfont"));
  const [first, last, yAdvance] = nums(tail.slice(tail.indexOf("Glyphs") + 6)).slice(0, 3);
  return { bitmap, glyphs, first, last, yAdvance };   // glyph: [offset, w, h, xAdvance, xOffset, yOffset]
}

const cpp = fs.readFileSync(path.join(__dirname, "../../firmware/glow/glow_runtime.cpp"), "utf8");
const digits = {};
for (const m of cpp.matchAll(/\{'(.)', \{((?:"[.#]*",? ?)+)\}\}/g)) digits[m[1]] = [...m[2].matchAll(/"([.#]*)"/g)].map((x) => x[1]);

const out = { classic, tiny: gfxFont("TomThumb.h"), pico: gfxFont("Picopixel.h"), digits };
fs.writeFileSync(path.join(__dirname, "../../functions/glow/fonts.json"), JSON.stringify(out));
console.log("fonts.json:", Object.keys(digits).join(""), "classic", classic.length / 5, "chars; tiny", out.tiny.glyphs.length, "pico", out.pico.glyphs.length);
