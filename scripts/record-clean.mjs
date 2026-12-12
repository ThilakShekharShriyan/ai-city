// Records one clean (caption-free) take of a replay and the time of each story beat, for the narrated cut.
// node scripts/record-clean.mjs <run id> [speed] [hold]   (server + web dev server running). Output: data/demo/clean/
// hold = seq:ms,... lingers after those events so each narrated beat has its own footage (see DEMO.md).
import { chromium } from "playwright";
import fs from "node:fs";
const OUT = "data/demo/clean", RUN = process.argv[2], SPEED = process.argv[3] ?? "1.5", HOLD = process.argv[4] ?? "";
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
const b = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const ctx = await b.newContext({ viewport: { width: 1600, height: 900 }, recordVideo: { dir: OUT, size: { width: 1600, height: 900 } } });
const p = await ctx.newPage(); const t0 = Date.now(); const marks = {};
const mark = (k) => { marks[k] = (Date.now() - t0) / 1000; console.log(marks[k].toFixed(1), k); };
await p.goto(`http://localhost:5173/?replay=${RUN}&speed=${SPEED}${HOLD ? `&hold=${HOLD}` : ""}`);
mark("start");
// Poll the page and stamp the first moment each beat becomes visible (robust to the live log scrolling past).
const CHECKS = `({
  checkpoint: !![...document.querySelectorAll(".stats div")].find((d) => d.textContent.includes("disk checkpoint")),
  forks: !![...document.querySelectorAll(".tag")].find((d) => d.textContent.includes("Neon")),
  examiner: /hidden tests sealed|tests the builders never see/.test(document.querySelector(".pipeline")?.textContent ?? ""),
  chaos: !![...document.querySelectorAll(".step")].find((d) => d.textContent.includes("Chaos monkey broke")),
  lab: !![...document.querySelectorAll(".step.s-active, .step.s-done")].find((d) => d.textContent.includes("Test Lab")),
  arcade: !![...document.querySelectorAll(".step.s-active, .step.s-done")].find((d) => d.textContent.includes("Arcade plays")),
  zencheck: (() => { const st = [...document.querySelectorAll(".step")].find((d) => d.textContent.includes("Arcade plays")); const m = st?.textContent.match(/(\\d+)\\/(\\d+) passed/); return !!m && +m[1] < +m[2]; })(),
  rewind: /Fresh fork/.test(document.querySelector(".feed")?.textContent ?? "") || !![...document.querySelectorAll(".step.s-active, .step.s-done")].find((d) => /Rewind/i.test(d.textContent)),
  hot: !!document.querySelector(".stats .hot"),
  winner: !!document.querySelector(".win"),
})`;
const deadline = Date.now() + 600000;
while (!marks.winner) {
  if (Date.now() > deadline) throw new Error(`no winner card after 10 min; marks so far: ${JSON.stringify(marks)}`);
  const now = await p.evaluate(CHECKS);
  for (const [k, v] of Object.entries(now)) if (v && marks[k] === undefined) mark(k);
  await p.waitForTimeout(150);
}
await p.waitForTimeout(15000);
await p.locator(".step button", { hasText: "Checkpoint the Archil disk" }).click(); mark("warehouse");
await p.waitForTimeout(14000);
await p.locator(".win button", { hasText: "Play" }).click(); mark("play");
await p.waitForTimeout(1500);
for (let i = 0; i < 12; i++) { await p.keyboard.press(["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"][i % 4]); await p.waitForTimeout(600); }
await p.locator(".player-bar button").click(); mark("back");
await p.locator(".camera button", { hasText: "Overview" }).click();
await p.waitForTimeout(10000); mark("end");
await ctx.close(); await b.close();
const [vid] = fs.readdirSync(OUT).filter((f) => f.endsWith(".webm"));
fs.renameSync(`${OUT}/${vid}`, `${OUT}/take.webm`);
fs.writeFileSync(`${OUT}/marks.json`, JSON.stringify(marks, null, 1));
