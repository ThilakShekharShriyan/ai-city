// Probe: deny-by-default egress on a sandbox that reads an Archil warehouse mount.
// Answers: does the mount still see new files, does `archil mount --branch` still work, is the internet
// blocked, and does a fork inherit the policy?
import "../../server/env.ts";
import * as archil from "disk";

const run = "egress" + Date.now().toString(36);
const disk = (await archil.createDisk({ name: `aicity-wh-${run}` } as any)).disk;
const sbs: archil.Sandbox[] = [];
const sh = async (sb: archil.Sandbox, cmd: string, env?: Record<string, string>) => {
  const r = await sb.exec(cmd, { timeoutSeconds: 60, ...(env ? { env } : {}) } as any);
  return `${r.exitCode} ${(r.stdout + r.stderr).trim().split("\n").slice(-1)[0]?.slice(0, 120)}`;
};
const NET = `node -e "fetch('https://example.com').then(r=>console.log('internet OPEN',r.status)).catch(e=>console.log('internet BLOCKED',e.cause?.code??e.message))"`;
try {
  const sb = await archil.createSandbox({ name: run, baseImage: "node:24-bookworm-slim", labels: { app: "ai-city", run, role: "lab" },
    maxTtlSeconds: 900, onTimeout: "delete", mounts: [{ disk, path: "/mnt/warehouse", readOnly: true }] } as any);
  sbs.push(sb);
  console.log("before lock:", await sh(sb, NET));
  console.log("network before:", JSON.stringify(await sb.getNetwork()));
  const t0 = Date.now();
  const eff = await sb.updateNetwork({ egress: { default: "deny", allow: ["*.archil.com"] } } as any);
  console.log(`locked in ${Date.now() - t0} ms →`, JSON.stringify(eff));
  console.log("after lock:", await sh(sb, NET));
  await disk.putObject("bundles/x/game.js", "export const v='x';");
  console.log("mount sees new file after lock:", await sh(sb, "archil invalidate-cache /mnt/warehouse >/dev/null 2>&1; cat /mnt/warehouse/bundles/x/game.js"));
  // branch mount under deny
  await disk.exec("archil checkpoints create /mnt/archil cp1");
  for (let i = 0; i < 20; i++) { try { await disk.createBranch({ name: "b1", fromCheckpoint: "cp1" }); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const tok = await disk.createToken(`${run}-t`);
  console.log("branch mount after lock:", await sh(sb, `mkdir -p /mnt/b1 && archil mount "$D" /mnt/b1 --region "$R" --branch b1 && cat /mnt/b1/bundles/x/game.js`,
    { ARCHIL_MOUNT_TOKEN: tok.token, D: disk.id, R: process.env.ARCHIL_REGION! }));
  await disk.removeTokenUser(tok.identifier).catch(() => {});
  // fork inheritance (a sandbox without mounts, like the workshop)
  const ws = await archil.createSandbox({ name: `${run}-ws`, baseImage: "node:24-bookworm-slim", labels: { app: "ai-city", run, role: "workshop" },
    maxTtlSeconds: 900, onTimeout: "delete" } as any);
  sbs.push(ws);
  await ws.updateNetwork({ egress: { default: "deny", allow: [] } } as any);
  console.log("workshop locked:", await sh(ws, NET));
  const f = await ws.fork({ name: `${run}-fork` } as any);
  sbs.push(f);
  console.log("fork network:", JSON.stringify(await f.getNetwork()), "→", await sh(f, NET));
} finally {
  for (const s of [...sbs].reverse()) { await s.stop().catch(() => {}); await s.delete().catch((e) => console.log("del", e.message)); }
  await disk.delete().catch((e) => console.log("disk", e.message));
}
