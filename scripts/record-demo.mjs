// Records the captioned demo: node scripts/record-demo.mjs <run id> cold, then ... main. Captions and numbers are for the
// "2048 but the tiles are planets" run with chaos on Zen; edit them if you record another run. Assembly steps: DEMO.md.
import { chromium } from "playwright";
import fs from "node:fs";
const OUT = "data/demo/take"; // run from the repo root, with the server and web dev server up
const RUN = process.argv[2], MODE = process.argv[3]; // "cold" | "main"
fs.mkdirSync(`${OUT}/${MODE}`, { recursive: true });
const b = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const ctx = await b.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1, recordVideo: { dir: `${OUT}/${MODE}`, size: { width: 1600, height: 900 } } });
const p = await ctx.newPage(); const t0 = Date.now(); const marks = {};
const mark = (k) => { marks[k] = (Date.now() - t0) / 1000; console.log(marks[k].toFixed(1), k); };
await p.addInitScript(() => {
  window.addEventListener("DOMContentLoaded", () => {
    const st = document.createElement("style");
    st.textContent = `#cap{position:fixed;left:750px;bottom:182px;transform:translateX(-50%);z-index:999;max-width:780px;text-align:center;font:600 21px/1.35 Geist,system-ui,sans-serif;color:#fff;background:rgba(6,9,20,.86);border:1px solid rgba(127,212,255,.45);border-radius:14px;padding:11px 20px;box-shadow:0 10px 40px rgba(0,0,0,.6),0 0 30px rgba(127,212,255,.15);opacity:0;transition:opacity .35s;pointer-events:none}#cap.on{opacity:1}`;
    document.head.appendChild(st);
    const d = document.createElement("div"); d.id = "cap"; document.body.appendChild(d);
    window.__cap = (t) => { d.classList.remove("on"); setTimeout(() => { d.textContent = t; if (t) d.classList.add("on"); }, d.textContent ? 250 : 0); };
  });
});
const cap = (t) => p.evaluate((t) => window.__cap(t), t);
const feed = (text, ms = 200000) => p.locator(".feed li", { hasText: text }).first().waitFor({ timeout: ms });
await p.goto(`http://localhost:5173/?replay=${RUN}&speed=5`);
mark("start");
if (MODE === "cold") {
  await cap("This AI game studio just crashed. Archil brought it back in 9.7 seconds. Here's how.");
  await feed("Fresh fork"); mark("fork");
  await p.locator(".stats .hot").waitFor({ timeout: 60000 }); mark("hot");
  await p.waitForTimeout(3500);
} else {
  await cap("One prompt. A Claude agent builds the foundation inside an Archil microVM.");
  await p.locator(".stats div", { hasText: "disk checkpoint" }).first().waitFor({ timeout: 240000 }); mark("checkpoint");
  await cap("The foundation is checkpointed on the Archil disk in 19 ms.");
  await p.locator(".tag", { hasText: "Neon" }).first().waitFor({ timeout: 240000 }); mark("forks");
  await p.waitForTimeout(2200);
  await cap("Then Archil forks the whole VM, memory and disk, into four rival studios. The workshop stays paused.");
  await p.waitForTimeout(8000);
  await cap("Each rival is a live fork: the same agent conversation, continued in its own style.");
  await p.locator(".step.s-active, .step.s-done", { hasText: "Test Lab" }).first().waitFor({ timeout: 240000 }); mark("lab");
  await cap("A sealed lab mounts the disk read-only, re-hashes every build and runs hidden tests.");
  await p.locator(".step.s-active, .step.s-done", { hasText: "Arcade plays" }).first().waitFor({ timeout: 240000 }); mark("arcade");
  await p.waitForTimeout(1500);
  await cap("A real Chromium arcade plays every game. One rival, Zen, was broken on purpose.");
  await feed("Fresh fork"); mark("fork");
  await cap("Archil forks the paused workshop again: a fresh VM at the foundation moment.");
  await p.locator(".stats .hot").waitFor({ timeout: 60000 }); mark("hot");
  await cap("Its files match the disk checkpoint byte for byte. Playable again in 9.7 seconds.");
  await p.locator(".win").waitFor({ timeout: 240000 }); mark("winner");
  await p.waitForTimeout(1200);
  await cap("Every game was played by a real browser in a microVM. Cozy pixel arcade wins.");
  await p.waitForTimeout(6500);
  await p.locator(".step button", { hasText: "Checkpoint the Archil disk" }).click(); mark("warehouse");
  await cap("This run: fork 1.6 s, branch 110 ms, mount 625 ms. Compute and storage snapshots agree.");
  await p.waitForTimeout(7500);
  await p.locator(".win button", { hasText: "Play" }).click(); mark("play");
  await cap("");
  await p.waitForTimeout(1800);
  for (const k of ["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"]) { await p.keyboard.press(k); await p.waitForTimeout(550); }
  await p.locator(".player-bar button").click(); mark("back");
  await p.locator(".camera button", { hasText: "Overview" }).click();
  await p.locator(".city canvas").click({ position: { x: 760, y: 120 } }).catch(() => {});
  await cap("8 microVMs, one Archil disk, 8 cents of compute. Then every machine shuts down. It's open source.");
  await p.waitForTimeout(7000);
}
mark("end");
await ctx.close(); await b.close();
fs.writeFileSync(`${OUT}/${MODE}/marks.json`, JSON.stringify(marks));
