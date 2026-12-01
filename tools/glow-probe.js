// Asks Gemini for a few Glow programs and reports how each went, with a text
// picture of one frame:   GEMINI_API_KEY=... node tools/glow-probe.js ["prompt" ...]
const { generateProgram } = require("../functions/glow/gemini");
const { testRun } = require("../functions/glow/engine");
const prompts = process.argv.slice(2).length ? process.argv.slice(2) : [
  "a unicorn running over a rainbow",
  "catch the falling stars game: move a basket left and right",
  "an underwater scene with jellyfish and bubbles",
];
const shade = (c) => {
  if (!c) return " ";
  const r = c >> 16, g = (c >> 8) & 255, b = c & 255, m = Math.max(r, g, b);
  if (m < 60) return ".";
  if (r > 200 && g > 200 && b > 200) return "W";
  if (r >= g && r >= b) return g > r * 0.6 ? "Y" : "R";
  if (g >= r && g >= b) return "G";
  return r > b * 0.6 ? "M" : "B";
};
(async () => {
  for (const p of prompts) {
    const t0 = Date.now();
    console.log("== " + p);
    try {
      const made = await generateProgram(p, { apiKey: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL || undefined,
        onAttempt: (a) => console.log("   attempt:", JSON.stringify(a)) });
      const run = testRun(made.src, "{}", { seconds: 3 });
      console.log(`   OK in ${((Date.now() - t0) / 1000).toFixed(1)} s: "${made.name}" -- ${made.about}`);
      console.log(`   ${made.src.split("\n").length} lines, ${run.avgWork} Lua steps/frame avg, ${run.peakWork} peak, buttons: ${run.inputs}`);
      const buf = run.engine.buf;
      for (let y = 0; y < 32; y++) console.log("   |" + Array.from({ length: 64 }, (_, x) => shade(buf[y * 64 + x])).join("") + "|");
    } catch (e) {
      console.log(`   FAILED after ${((Date.now() - t0) / 1000).toFixed(1)} s: ${e.message}`);
    }
  }
})();
