// Test runner used inside the Test Lab sandbox. Dependency-free.
// Usage: node run.mjs <bundleDir> <suite.mjs>... [--stdin]   Prints one JSON line per test, then a summary line.
//
// The game under test is untrusted and is imported into this process, so the runner is built to survive it:
//  - The orchestrator starts it as
//      node --permission --frozen-intrinsics --allow-fs-read=<checks> --allow-fs-read=<bundle> run.mjs ... --stdin
//    so the game can't read files outside those two folders, spawn processes, or patch built-ins
//    (Object, String.prototype, JSON, Promise, ...) to spy on or rewrite what the runner does.
//  - With --stdin, the hidden suites and a per-run nonce arrive on stdin as {nonce, suites}. Everything is read and
//    every suite is COMPILED before the game is imported; afterwards no suite source is kept in memory.
//    Suites are compiled with new Function in strict mode, with no file or URL identity, so they don't show up in
//    stack traces or as functions the game could read.
//  - Every output line carries the nonce and is written with a captured fs.writeSync. Anything the game prints
//    itself (it can't know the nonce) is ignored by the orchestrator, and so is a run with no nonce'd summary.
//  - Tests get a private copy of node:assert taken before the game loads, so the game can't stub assertions.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { writeSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const argv = process.argv.slice(2);
const useStdin = argv.includes("--stdin");
const [bundleDir, ...suitePaths] = argv.filter((a) => a !== "--stdin");
const stringify = JSON.stringify, sT = setTimeout, cT = clearTimeout, now = performance.now.bind(performance), exit = process.exit.bind(process);
const A = Object.freeze({ ...assert });

let nonce = randomBytes(12).toString("hex"), stdinSuites = {};
if (useStdin) {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  try {
    const j = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    if (typeof j.nonce === "string" && j.nonce) nonce = j.nonce;
    stdinSuites = j.suites ?? {};
  } catch { stdinSuites = {}; }
}
const out = (o) => writeSync(1, stringify({ ...o, n: nonce }) + "\n");
const TIMEOUT_MS = 5000;

/** Compile `export default [...]` into a strict function with no file or URL identity. */
function evalSuite(src) {
  if (/^\s*import\s/m.test(src)) throw new Error("hidden suites may not use import statements; use ctx.assert");
  const body = `"use strict";\n` + src.replace(/export\s+default\s+/, "return ");
  return new Function(body)();
}
const suiteNameOf = (p) => {
  const parts = p.split("/");
  let n = parts.pop().replace(/\.(test\.)?mjs$/, "");
  if (n === "suite") n = parts.pop() ?? n;
  return n;
};

// Load and compile every suite BEFORE the untrusted game runs.
const plan = [];
for (const p of suitePaths) {
  try {
    const tests = (await import(pathToFileURL(resolve(p)).href)).default;
    if (!Array.isArray(tests)) throw new Error("suite must export an array of {name, fn}");
    plan.push({ name: suiteNameOf(p), tests });
  } catch (e) { plan.push({ name: suiteNameOf(p), error: String(e?.message ?? e).slice(0, 400) }); }
}
for (const [name, src] of Object.entries(stdinSuites)) {
  try {
    const tests = evalSuite(src);
    if (!Array.isArray(tests)) throw new Error("suite must export an array of {name, fn}");
    plan.push({ name, tests: tests.map((t) => ({ name: String(t.name), fn: t.fn })) });
  } catch (e) { plan.push({ name, error: String(e?.message ?? e).slice(0, 400) }); }
}
stdinSuites = null;

let mod, source = "";
try {
  source = await readFile(resolve(bundleDir, "game.js"), "utf8");
  mod = await import(pathToFileURL(resolve(bundleDir, "game.js")).href);
} catch (e) {
  out({ suite: "load", name: "game.js imports in Node", status: "failed", ms: 0, message: String(e?.message ?? e).slice(0, 400) });
  out({ summary: true, passed: 0, failed: 1 });
  exit(0);
}

const ctx = Object.freeze({ createGame: mod.createGame, ACTIONS: mod.ACTIONS, KEYMAP: mod.KEYMAP, assert: A, source });
let passed = 0, failed = 0;
for (const s of plan) {
  if (s.error) { out({ suite: s.name, name: "suite loads", status: "error", ms: 0, message: s.error }); continue; }
  for (const t of s.tests) {
    const t0 = now();
    let timer;
    try {
      await Promise.race([
        Promise.resolve().then(() => t.fn(ctx)),
        new Promise((_, rej) => { timer = sT(() => rej(new Error(`timed out after ${TIMEOUT_MS} ms`)), TIMEOUT_MS); }),
      ]);
      passed++;
      out({ suite: s.name, name: t.name, status: "passed", ms: Math.round(now() - t0) });
    } catch (e) {
      failed++;
      let message;
      try { message = String(e?.message ?? e).slice(0, 400); } catch { message = "test threw a value that can't be printed"; }
      out({ suite: s.name, name: t.name, status: "failed", ms: Math.round(now() - t0), message });
    } finally { cT(timer); }
  }
}
out({ summary: true, passed, failed });
exit(0);
