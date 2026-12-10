// Test runner used inside the Test Lab sandbox. Dependency-free.
// Usage: node run.mjs <bundleDir> <suite.mjs>... [--stdin]   Prints one JSON line per test, then a summary line.
//
// With --stdin, extra suites arrive as JSON {name: source} on stdin and are read BEFORE the game is imported.
// They are evaluated with new Function (no file path, no URL), so in a runner started with
//   node --permission --allow-fs-read=<checks> --allow-fs-read=<bundle> run.mjs ... --stdin
// the untrusted game can neither read the hidden test files nor find their source in a stack trace.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const argv = process.argv.slice(2);
const useStdin = argv.includes("--stdin");
const [bundleDir, ...suites] = argv.filter((a) => a !== "--stdin");
let stdinSuites = {};
if (useStdin) {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  try { stdinSuites = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { stdinSuites = {}; }
}
/** Evaluate `export default [...]` without giving it a file or URL identity. */
function evalSuite(src) {
  if (/^\s*import\s/m.test(src)) throw new Error("hidden suites may not use import statements; use ctx.assert");
  const body = src.replace(/export\s+default\s+/, "return ");
  return new Function(body)();
}
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const TIMEOUT_MS = 5000;

let mod, source = "";
try {
  source = await readFile(resolve(bundleDir, "game.js"), "utf8");
  mod = await import(pathToFileURL(resolve(bundleDir, "game.js")).href);
} catch (e) {
  out({ suite: "load", name: "game.js imports in Node", status: "failed", ms: 0, message: String(e?.message ?? e).slice(0, 400) });
  out({ summary: true, passed: 0, failed: 1 });
  process.exit(0);
}

const ctx = { createGame: mod.createGame, ACTIONS: mod.ACTIONS, KEYMAP: mod.KEYMAP, assert, source };
let passed = 0, failed = 0;

const plan = [
  ...suites.map((p) => ({ path: p })),
  ...Object.entries(stdinSuites).map(([name, src]) => ({ name, src })),
];
for (const item of plan) {
  let suiteName = item.name;
  if (item.path) {
    const parts = item.path.split("/");
    suiteName = parts.pop().replace(/\.(test\.)?mjs$/, "");
    if (suiteName === "suite") suiteName = parts.pop() ?? suiteName;
  }
  let tests;
  try {
    tests = item.src !== undefined ? evalSuite(item.src) : (await import(pathToFileURL(resolve(item.path)).href)).default;
    if (!Array.isArray(tests)) throw new Error("suite must export an array of {name, fn}");
  } catch (e) {
    out({ suite: suiteName, name: "suite loads", status: "error", ms: 0, message: String(e?.message ?? e).slice(0, 400) });
    continue;
  }
  for (const t of tests) {
    const t0 = performance.now();
    try {
      await Promise.race([
        Promise.resolve().then(() => t.fn(ctx)),
        new Promise((_, rej) => setTimeout(() => rej(new Error(`timed out after ${TIMEOUT_MS} ms`)), TIMEOUT_MS)),
      ]);
      passed++;
      out({ suite: suiteName, name: t.name, status: "passed", ms: Math.round(performance.now() - t0) });
    } catch (e) {
      failed++;
      out({ suite: suiteName, name: t.name, status: "failed", ms: Math.round(performance.now() - t0),
            message: String(e?.message ?? e).slice(0, 400) });
    }
  }
}
out({ summary: true, passed, failed });
process.exit(0);
