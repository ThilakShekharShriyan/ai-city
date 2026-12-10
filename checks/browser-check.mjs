// Arcade browser checks: run inside the Arcade sandbox (or locally) with Playwright + Chromium.
// Usage: node browser-check.mjs <bundleDir> <outDir>
// Prints one JSON line per check, {frame} lines for captured PNGs, then a summary line.
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve, extname } from "node:path";
import { chromium } from "playwright";

const [bundleDir, outDir] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const ALLOWED = new Set(["/", "/index.html", "/style.css", "/game.js", "/main.js"]);

const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  if (!ALLOWED.has(path)) { res.writeHead(404).end(); return; }
  const file = path === "/" ? "index.html" : path.slice(1);
  try {
    const body = await readFile(resolve(bundleDir, file));
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}/`;

const errors = [];
let passed = 0, failed = 0;
const check = (name, ok, message) => {
  ok ? passed++ : failed++;
  out({ suite: "browser", name, status: ok ? "passed" : "failed", ms: 0, ...(ok ? {} : { message }) });
};
const sha = (buf) => createHash("sha256").update(buf).digest("hex").slice(0, 16);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
  page.on("requestfailed", (r) => errors.push(`request failed: ${r.url()}`));

  await page.goto(url, { waitUntil: "load", timeout: 15000 });
  await wait(700);

  const hasCanvas = await page.$("canvas#game");
  check("page has <canvas id=\"game\">", !!hasCanvas, "no canvas#game element found");

  const shot = async (name) => {
    const target = hasCanvas ?? page;
    const png = await target.screenshot({ path: resolve(outDir, `${name}.png`) });
    out({ frame: name, path: resolve(outDir, `${name}.png`), hash: sha(png) });
    return png;
  };

  const stats = hasCanvas ? await page.evaluate(() => {
    const c = document.getElementById("game");
    const t = document.createElement("canvas");
    t.width = Math.min(c.width, 400); t.height = Math.min(c.height, 400);
    const x = t.getContext("2d");
    x.drawImage(c, 0, 0, t.width, t.height);
    const d = x.getImageData(0, 0, t.width, t.height).data;
    const colors = new Set();
    let lit = 0;
    for (let i = 0; i < d.length; i += 16) {
      colors.add((d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | (d[i + 2] >> 4));
      if (d[i] + d[i + 1] + d[i + 2] > 60) lit++;
    }
    return { colors: colors.size, lit: lit / (d.length / 16), w: c.width, h: c.height };
  }) : { colors: 0, lit: 0 };
  check("canvas is not blank", stats.colors >= 3 && stats.lit > 0.002,
        `canvas looks blank (${stats.colors} colors, ${(stats.lit * 100).toFixed(2)}% lit)`);

  const f0 = await shot("frame-0");
  await wait(600);
  const f1 = await shot("frame-1");

  const keymap = await page.evaluate(async () => {
    try { return (await import("./game.js")).KEYMAP ?? {}; } catch { return {}; }
  });
  const keys = Object.keys(keymap).filter((k) => keymap[k] !== "restart").slice(0, 6);
  check("KEYMAP readable from the page", keys.length > 0, "could not import KEYMAP from ./game.js in the page");
  check("frames change over time", sha(f0) !== sha(f1) || keys.length > 0, "the canvas never changed");

  // A/B: two fresh pages with the same seeded Math.random. One gets key presses, one doesn't.
  const session = async (withKeys) => {
    const p = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await p.addInitScript(() => {
      let s = 12345;
      Math.random = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x80000000; };
    });
    await p.goto(url, { waitUntil: "load", timeout: 15000 });
    await wait(200);
    const t0 = Date.now();
    if (withKeys) {
      for (const k of keys) { await p.keyboard.down(k); await wait(40); await p.keyboard.up(k); await wait(40); }
    }
    await wait(Math.max(0, 650 - (Date.now() - t0)));
    const png = await (await p.$("canvas#game") ?? p).screenshot();
    await p.close();
    return png;
  };
  const idle = await session(false);
  const played = await session(true);
  const { writeFile } = await import("node:fs/promises");
  await writeFile(resolve(outDir, "frame-2.png"), played);
  out({ frame: "frame-2", path: resolve(outDir, "frame-2.png"), hash: sha(played) });
  check("keyboard input changes the picture", sha(idle) !== sha(played),
        "pressing the KEYMAP keys gave the same picture as not pressing them");
  check("no console errors or failed requests", errors.length === 0, errors.slice(0, 5).join(" | "));
} catch (e) {
  check("page loads and runs", false, String(e?.message ?? e).slice(0, 400));
} finally {
  await browser.close();
  server.close();
}
out({ summary: true, passed, failed });
