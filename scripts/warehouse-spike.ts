// npm run spike:warehouse — proves the Archil storage primitives AI City's warehouse needs, with timings.
//   1. fork a running workshop (no mounts) → time until the fork runs its first command
//   2. publish the foundation to a run-specific warehouse disk; lab + arcade mount it read-only and
//      independently report the same digest
//   3. checkpoint the warehouse; branch it; break the game on the branch; the original keeps its digest
//   4. recover: a fresh branch from the same checkpoint → original digest → Chromium plays it again
import "../server/env.ts";
import * as archil from "disk";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { BUNDLE_FILES, digestOf } from "../server/bundle.ts";
import { IMAGES } from "../server/machines.ts";

const REGION = process.env.ARCHIL_REGION!;
const run = `spike${Date.now().toString(36)}`;
const out: Record<string, unknown> = { run, region: REGION, date: new Date().toISOString() };
const sandboxes: archil.Sandbox[] = [];
const ms = async <T>(label: string, fn: () => Promise<T>): Promise<T> => {
  const t0 = performance.now();
  try {
    const v = await fn();
    const d = Math.round(performance.now() - t0);
    out[label] = d;
    console.log(`  ✓ ${label.padEnd(52)} ${String(d).padStart(6)} ms`);
    return v;
  } catch (e) {
    out[label] = `FAILED: ${(e as Error).message}`;
    console.log(`  ✗ ${label}: ${(e as Error).message}`);
    throw e;
  }
};
const sh = async (sb: archil.Sandbox, cmd: string, env?: Record<string, string>) => {
  const r = await sb.exec(cmd, { timeoutSeconds: 300, ...(env ? { env } : {}) } as any);
  if (r.exitCode !== 0) throw new Error(`${cmd.slice(0, 60)} → exit ${r.exitCode}: ${(r.stderr || r.stdout).slice(-400)}`);
  return r.stdout.trim();
};
// Same digest as server/bundle.ts, computed inside the VM from files read through the mount.
const DIGEST_JS = `const fs=require('fs'),c=require('crypto'),d=process.argv[2],h=c.createHash('sha256');
for (const n of ${JSON.stringify(BUNDLE_FILES)}) { const b=fs.readFileSync(d+'/'+n); h.update(n+'\\0'+b.length+'\\0'); h.update(b); }
console.log(h.digest('hex'))`;
const hasDigest = new Set<string>();
const digestIn = async (sb: archil.Sandbox, dir: string) => {
  if (!hasDigest.has(sb.id)) { await sb.files.uploadFile(new TextEncoder().encode(DIGEST_JS), "/opt/digest.cjs"); hasDigest.add(sb.id); }
  return sh(sb, `node /opt/digest.cjs ${dir}`);
};
const labels = (role: string) => ({ app: "ai-city", run, role });

const files: Record<string, string> = {};
for (const f of BUNDLE_FILES) files[f] = await readFile(`game/showcase/snake/fixture/${f}`, "utf8");
const original = digestOf(files);
console.log(`AI City warehouse spike · ${run} · foundation ${original.slice(0, 12)}`);

let wh: archil.Disk | undefined;
let tokenId: string | undefined;
try {
  // ── 1. Live fork, exactly as the city does it today (no mounts on workshop or rivals) ──────────────
  const workshop = await ms("create workshop sandbox", () => archil.createSandbox({
    name: `${run}-workshop`, baseImage: IMAGES.node, vcpuCount: 1, memSizeMiB: 1024, labels: labels("workshop"),
    maxTtlSeconds: 1800, onTimeout: "delete" } as any));
  sandboxes.push(workshop);
  await sh(workshop, "mkdir -p /work && echo foundation > /work/state && (nohup sh -c 'while true; do date +%s%N > /work/tick; sleep 0.1; done' >/dev/null 2>&1 &)");
  const rival = await ms("fork running workshop → rival runs first command", async () => {
    const f = await workshop.fork({ name: `${run}-rival`, labels: labels("rival") } as any);
    sandboxes.push(f);
    await sh(f, "cat /work/state");
    return f;
  });

  // ── 2. Warehouse: a run-specific disk; lab + arcade mount it read-only ─────────────────────────────
  wh = await ms("create run warehouse disk", async () => (await archil.createDisk({ name: `aicity-wh-${run}` } as any)).disk);
  out.disk = wh!.id;
  await ms("publish foundation (4 files + DIGEST) via object API", async () => {
    for (const f of BUNDLE_FILES) await wh!.putObject(`foundation/${f}`, files[f]);
    await wh!.putObject("foundation/DIGEST", original + "\n");
  });
  const mounts = [{ disk: wh!, path: "/mnt/warehouse", readOnly: true }];
  const [lab, arcade] = await ms("create lab + arcade with warehouse mounted read-only", () => Promise.all([
    archil.createSandbox({ name: `${run}-lab`, baseImage: IMAGES.node, vcpuCount: 1, memSizeMiB: 1024, labels: labels("lab"),
      maxTtlSeconds: 1800, onTimeout: "delete", mounts } as any),
    archil.createSandbox({ name: `${run}-arcade`, baseImage: IMAGES.arcade, vcpuCount: 2, memSizeMiB: 4096, labels: labels("arcade"),
      maxTtlSeconds: 1800, onTimeout: "delete", mounts } as any),
  ]));
  sandboxes.push(lab, arcade);
  const [dLab, dArcade] = await ms("lab + arcade digest the foundation through the mount", () =>
    Promise.all([digestIn(lab, "/mnt/warehouse/foundation"), digestIn(arcade, "/mnt/warehouse/foundation")]));
  out.digest_lab = dLab; out.digest_arcade = dArcade;
  console.log(`    host ${original.slice(0, 12)} · lab ${dLab.slice(0, 12)} · arcade ${dArcade.slice(0, 12)} → ${dLab === original && dArcade === original ? "MATCH" : "MISMATCH"}`);
  const ro = await lab.exec("touch /mnt/warehouse/foundation/x 2>&1; echo rc=$?");
  console.log(`    lab write attempt: ${ro.stdout.trim().split("\n").at(-1)} (${ro.stdout.includes("Read-only") ? "read-only enforced" : "check"})`);

  // ── 3. Checkpoint, branch, break the branch, original untouched ────────────────────────────────────
  const cp = `foundation-${run}`;
  const cpRes = await ms("checkpoint warehouse (disk.exec → archil checkpoints create)", async () => {
    const r = await wh!.exec(`archil checkpoints create /mnt/archil ${cp} 2>&1 || sudo archil checkpoints create /mnt/archil ${cp} 2>&1`);
    if ((r as any).exitCode !== 0) throw new Error(`${(r as any).stdout} ${(r as any).stderr}`);
    return r as any;
  });
  console.log(`    ${String(cpRes.stdout).trim().split("\n").slice(-2).join(" · ")}${cpRes.timing ? ` · server timing ${JSON.stringify(cpRes.timing)}` : ""}`);
  let branchMs: number | undefined;
  for (let i = 0; i < 20; i++) { // the checkpoint must be committed before it can be branched
    try { const t0 = performance.now(); await wh!.createBranch({ name: "broken", fromCheckpoint: cp }); branchMs = Math.round(performance.now() - t0); break; }
    catch (e) { if (i === 19) throw e; await new Promise((r) => setTimeout(r, 250)); }
  }
  out["create branch 'broken' (API)"] = branchMs;
  console.log(`  ✓ ${"create branch 'broken' (API)".padEnd(52)} ${String(branchMs).padStart(6)} ms`);

  const tok = await wh!.createToken(`aicity-${run}`);
  tokenId = tok.identifier;
  const mountEnv = { ARCHIL_MOUNT_TOKEN: tok.token, DISK: wh!.id, REGION };
  console.log(`    archil CLI in rival: ${(await rival.exec("command -v archil || echo missing")).stdout.trim()}`);
  await ms("rival mounts branch 'broken' (archil mount --branch)", () =>
    sh(rival, `mkdir -p /mnt/broken && archil mount "$DISK" /mnt/broken --region "$REGION" --branch broken`, mountEnv));
  // A visible "bad edit": the canvas background turns blood red and the snake goes grey.
  await sh(rival, `sed -i 's/#0b0f1e/#7a0010/g; s/#39ffb6/#777777/g; s/#b8fff0/#999999/g' /mnt/broken/foundation/main.js && sync`);
  const dBroken = await digestIn(rival, "/mnt/broken/foundation");
  const dOrigAfter = await digestIn(lab, "/mnt/warehouse/foundation");
  out.digest_broken = dBroken; out.digest_original_after = dOrigAfter;
  console.log(`    branch 'broken' ${dBroken.slice(0, 12)} · original still ${dOrigAfter.slice(0, 12)} → ${dBroken !== original && dOrigAfter === original ? "ISOLATED" : "NOT ISOLATED"}`);

  // ── 4. Recover from the checkpoint and prove the game plays ────────────────────────────────────────
  await sh(arcade, "mkdir -p /work/arcade && cd /work/arcade && npm init -y >/dev/null && npm install --no-audit --no-fund playwright@1.65.2 >/dev/null 2>&1");
  await arcade.files.uploadFile(await readFile("checks/browser-check.mjs"), "/work/arcade/browser-check.mjs");
  const t0 = performance.now();
  await ms("recover: create branch 'recovered' from checkpoint", () => wh!.createBranch({ name: "recovered", fromCheckpoint: cp }));
  await ms("recover: arcade mounts branch 'recovered'", () =>
    sh(arcade, `mkdir -p /mnt/recovered && archil mount "$DISK" /mnt/recovered --region "$REGION" --branch recovered`, mountEnv));
  const dRecovered = await digestIn(arcade, "/mnt/recovered/foundation");
  const play = await sh(arcade, "cd /work/arcade && node browser-check.mjs /mnt/recovered/foundation /work/frames/recovered 2>&1 | tail -1");
  out["recover: total until recovered game passes Chromium"] = Math.round(performance.now() - t0);
  out.digest_recovered = dRecovered;
  console.log(`  ✓ ${"recover: total until recovered game passes Chromium".padEnd(52)} ${String(out["recover: total until recovered game passes Chromium"]).padStart(6)} ms`);
  console.log(`    recovered ${dRecovered.slice(0, 12)} → ${dRecovered === original ? "EQUALS ORIGINAL" : "DIFFERENT"} · chromium ${play}`);

  // side-by-side frames: broken branch vs recovered
  await sh(arcade, `mkdir -p /mnt/broken2 && archil mount "$DISK" /mnt/broken2 --region "$REGION" --branch broken`, mountEnv).catch((e) => console.log(`    (arcade could not mount 'broken' alongside: ${(e as Error).message.slice(0, 120)})`));
  await arcade.exec("cd /work/arcade && node browser-check.mjs /mnt/broken2/foundation /work/frames/broken >/dev/null 2>&1", { timeoutSeconds: 120 } as any);
  await mkdir("data/spike", { recursive: true });
  for (const v of ["recovered", "broken"]) {
    const chunks: Uint8Array[] = [];
    try {
      await arcade.files.downloadFile(`/work/frames/${v}/frame-0.png`, (c: Uint8Array) => { chunks.push(c); });
      await writeFile(`data/spike/${v}.png`, Buffer.concat(chunks));
      console.log(`    saved data/spike/${v}.png`);
    } catch (e) { console.log(`    no ${v} frame: ${(e as Error).message.slice(0, 100)}`); }
  }
} catch {
  process.exitCode = 1;
} finally {
  for (const sb of [...sandboxes].reverse()) {
    try { await sb.stop(); } catch {}
    try { await sb.delete(); } catch (e) { console.log(`    could not delete ${sb.name}: ${(e as Error).message}`); }
  }
  if (wh && tokenId) await wh.removeTokenUser(tokenId).catch(() => {});
  if (wh && !process.argv.includes("--keep")) await wh.delete().then(() => console.log("    warehouse disk deleted")).catch((e) => console.log(`    disk delete: ${(e as Error).message}`));
  await mkdir("data", { recursive: true });
  await writeFile("data/warehouse-spike.json", JSON.stringify(out, null, 2));
  console.log("results → data/warehouse-spike.json");
}
