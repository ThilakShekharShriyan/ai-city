// Test runner used inside the Test Lab sandbox. Dependency-free.
// Usage: node run.mjs <bundleDir> <suite.mjs>...   Prints one JSON line per test, then a summary line.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [bundleDir, ...suites] = process.argv.slice(2);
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

for (const suitePath of suites) {
  const parts = suitePath.split("/");
  let suiteName = parts.pop().replace(/\.(test\.)?mjs$/, "");
  if (suiteName === "suite") suiteName = parts.pop() ?? suiteName;
  let tests;
  try {
    tests = (await import(pathToFileURL(resolve(suitePath)).href)).default;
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
