// npm run preflight   The rehearsal check to run before recording or demoing. Stops at the first failure.
//   1. typecheck server + web          4. warehouse spike on Archil (mounts, checkpoint, branch, recovery)
//   2. test harness on the fixture     5. a fixture city on Archil with the chaos monkey → must rewind + pick a winner
//   3. security check (no builds)      6. no ai-city sandboxes left behind
// Flags: --fast skips 4. Needs the API server running for 3 (npm run server).
import { spawnSync } from "node:child_process";
import "../server/env.ts";

const fast = process.argv.includes("--fast");
const results: [string, boolean, string][] = [];
function step(name: string, cmd: string, args: string[], check: (out: string) => boolean = () => true, env: Record<string, string> = {}) {
  const t0 = Date.now();
  process.stdout.write(`… ${name}`);
  const r = spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, ...env }, maxBuffer: 64 << 20 });
  const out = (r.stdout ?? "") + (r.stderr ?? "");
  const ok = r.status === 0 && check(out);
  const s = ((Date.now() - t0) / 1000).toFixed(0);
  process.stdout.write(`\r${ok ? "✓" : "✗"} ${name} (${s} s)\n`);
  results.push([name, ok, s]);
  if (!ok) { console.log(out.split("\n").slice(-25).join("\n")); process.exit(1); }
  return out;
}

step("typecheck server", "npx", ["tsc", "--noEmit", "-p", "."]);
step("typecheck web", "npx", ["tsc", "--noEmit", "-p", "web"]);
step("test harness: 13 checks on the snake fixture", "node",
  ["checks/run.mjs", "game/showcase/snake/fixture", "checks/universal.mjs", "game/showcase/snake/suite.mjs"],
  (o) => /"summary":true,"passed":13,"failed":0/.test(o));
const api = process.env.AI_CITY_API ?? "http://localhost:8787", preview = process.env.AI_CITY_PREVIEW ?? "http://localhost:8788";
step("malicious game vs the lab runner", "npx", ["tsx", "scripts/lab-attack-check.ts"], (o) => /held against every attack/.test(o));
step(`security check against ${api} (no builds)`, "npx", ["tsx", "scripts/security-check.ts", api, preview, "--no-builds"], (o) => / 0 failed/.test(o));
if (!fast) step("warehouse spike on Archil", "npx", ["tsx", "scripts/warehouse-spike.ts"], (o) => /ISOLATED/.test(o) && /MATCH/.test(o));
step("fixture city on Archil with chaos=cozy", "npx", ["tsx", "scripts/run.ts", "--chaos=cozy", "neon snake"],
  (o) => /rewind .*playable=true .*vm=checkpoint:true/.test(o) && /run\.finished/.test(o) && /"winner":"[0-9a-f]{64}"/.test(o), { AI_CITY_FIXTURE: "1", RIVALS: "3" });
step("no ai-city sandboxes left behind", "npx", ["tsx", "-e",
  `import("disk").then(async (a) => { await import("./server/env.ts"); const s = await a.listSandboxes({ labels: { app: "ai-city" } } as any); console.log("left:", s.length); process.exit(s.length ? 1 : 0); })`]);
console.log(`\nPreflight passed: ${results.length} steps. Ready to demo.`);
