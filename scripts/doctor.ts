// npm run doctor — proves the Archil account can do everything AI City needs, with timings.
//   1. create a sandbox  2. exec  3. upload/download  4. fork it WHILE RUNNING  5. exec in the fork
//   6. the vault disk: put, append, get, share   7. (--arcade) headless Chromium in a Playwright sandbox
//   8. clean up (forks first)
import "../server/env.ts";
import * as archil from "disk";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { ArchilBackend, IMAGES, type Machine } from "../server/machines.ts";
import { getVault } from "../server/vault.ts";

const withArcade = process.argv.includes("--arcade");
const results: Record<string, unknown> = { date: new Date().toISOString(), region: process.env.ARCHIL_REGION };
const made: Machine[] = [];
const step = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
  const t0 = performance.now();
  try {
    const v = await fn();
    const ms = Math.round(performance.now() - t0);
    console.log(`  ✓ ${name.padEnd(44)} ${String(ms).padStart(6)} ms`);
    results[name] = ms;
    return v;
  } catch (e) {
    console.log(`  ✗ ${name}: ${(e as Error).message}`);
    results[name] = `FAILED: ${(e as Error).message}`;
    throw e;
  }
};

if (!process.env.ARCHIL_API_KEY) { console.error("ARCHIL_API_KEY is not set in .env"); process.exit(1); }
const backend = new ArchilBackend();
const run = `doctor-${Date.now().toString(36)}`;
console.log(`AI City doctor · region ${process.env.ARCHIL_REGION ?? "(default)"}`);

try {
  const existing = await step("list sandboxes", () => archil.listSandboxes());
  console.log(`    ${existing.length} sandboxes on the account`);

  const { machine: base } = await step("create sandbox (node:24, 1 vCPU, 1 GiB)", () =>
    backend.create({ name: `${run}-base`, role: "workshop", runId: run, image: IMAGES.node, vcpu: 1, memMiB: 1024 }));
  made.push(base);
  const uname = await step("first exec", () => base.exec("uname -sr; nproc; node --version"));
  console.log(`    ${uname.stdout.trim().replaceAll("\n", " · ")}`);
  await step("exec (warm)", () => base.exec("true"));
  await step("upload file", () => base.upload("/work/game/hello.txt", "hello from the host\n"));
  const back = await step("download file", () => base.download("/work/game/hello.txt"));
  if (new TextDecoder().decode(back!) !== "hello from the host\n") throw new Error("round-trip mismatch");

  // Start a background process so the fork demonstrably carries live memory/process state.
  await base.exec("nohup sh -c 'i=0; while true; do i=$((i+1)); echo $i > /work/counter; sleep 0.2; done' >/dev/null 2>&1 &");
  await new Promise((r) => setTimeout(r, 1200));
  const { machine: fork } = await step("fork running sandbox", () => base.fork(`${run}-fork`, "rival"));
  made.push(fork);
  const fx = await step("first exec in fork", () => fork.exec("cat /work/game/hello.txt; sleep 0.6; cat /work/counter; pgrep -c sh || true"));
  console.log(`    fork sees: ${fx.stdout.trim().replaceAll("\n", " · ")}`);
  await step("fork isolation (write in fork, read in base)", async () => {
    await fork.exec("echo fork-only > /work/game/only-in-fork.txt");
    const r = await base.exec("test -f /work/game/only-in-fork.txt && echo LEAK || echo isolated");
    if (!r.stdout.includes("isolated")) throw new Error("fork write visible in base");
  });

  const vault = await step("vault disk ready", () => getVault());
  console.log(`    ${vault.label}`);
  await step("vault put", () => vault.put(`doctor/${run}.txt`, "ok"));
  await step("vault append", () => vault.append(`doctor/${run}.log`, "line\n"));
  await step("vault get", async () => { if (!(await vault.get(`doctor/${run}.txt`))) throw new Error("missing"); });
  const url = await step("vault share URL", () => vault.share(`doctor/${run}.txt`, 600));
  console.log(`    share url ${url ? "created" : "unavailable"}`);
  const usd = await base.usageUsd();
  console.log(`    usage API: ${usd === null ? "no cost field found (check the response shape)" : `$${usd}`}`);

  if (withArcade) {
    const { machine: arcade } = await step("create arcade sandbox (playwright image)", () =>
      backend.create({ name: `${run}-arcade`, role: "arcade", runId: run, image: IMAGES.arcade, vcpu: 2, memMiB: 4096 }));
    made.push(arcade);
    const inst = await step("npm install playwright", () => arcade.exec(
      "mkdir -p /work/arcade && cd /work/arcade && npm init -y >/dev/null && npm install --no-audit --no-fund playwright@1.65.2 2>&1 | tail -2",
      { timeoutSeconds: 400 }));
    console.log(`    ${inst.stdout.trim().split("\n").at(-1)}`);
    await arcade.upload("/work/arcade/browser-check.mjs", await readFile("checks/browser-check.mjs", "utf8"));
    for (const f of ["index.html", "style.css", "game.js", "main.js"]) {
      await arcade.upload(`/work/b/snake/${f}`, await readFile(`game/showcase/snake/fixture/${f}`, "utf8"));
    }
    const bc = await step("browser check on Snake (Chromium in a microVM)", () =>
      arcade.exec("node browser-check.mjs /work/b/snake /work/frames/snake 2>&1", { cwd: "/work/arcade", timeoutSeconds: 180 }));
    console.log(bc.stdout.split("\n").filter((l) => l.includes('"suite"') || l.includes("summary") || l.includes("Error")).map((l) => `    ${l.slice(0, 150)}`).join("\n"));
    const png = await arcade.download("/work/frames/snake/frame-2.png");
    if (png) { await mkdir("data", { recursive: true }); await writeFile("data/doctor-arcade-frame.png", png); console.log("    saved data/doctor-arcade-frame.png"); }
  }
} catch {
  process.exitCode = 1;
} finally {
  for (const m of [...made].reverse()) {
    await step(`retire ${m.name}`, () => m.retire()).catch(() => {});
  }
  await mkdir("data", { recursive: true });
  await writeFile("data/doctor.json", JSON.stringify(results, null, 2));
  console.log("results saved to data/doctor.json");
}
