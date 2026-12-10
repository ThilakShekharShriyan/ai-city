import "../../server/env.ts";
import * as archil from "disk";
const run = "fresh" + Date.now().toString(36);
const disk = (await archil.createDisk({ name: `aicity-wh-${run}` } as any)).disk;
const sb = await archil.createSandbox({ name: run, baseImage: "node:24-bookworm-slim", labels: { app: "ai-city", run, role: "lab" },
  maxTtlSeconds: 600, onTimeout: "delete", mounts: [{ disk, path: "/mnt/warehouse", readOnly: true }] } as any);
try {
  console.log("initial ls:", (await sb.exec("ls -la /mnt/warehouse")).stdout.trim().split("\n").length, "lines");
  for (const k of ["a", "b"]) {
    await disk.putObject(`bundles/${k}/game.js`, `export const v="${k}";`);
    const t0 = Date.now(); let seen = false;
    for (let i = 0; i < 40 && !seen; i++) {
      seen = (await sb.exec(`archil invalidate-cache /mnt/warehouse >/dev/null 2>&1; cat /mnt/warehouse/bundles/${k}/game.js 2>/dev/null`)).stdout.includes(`"${k}"`);
      if (!seen) await new Promise((r) => setTimeout(r, 250));
    }
    console.log(`(invalidate-cache) new file ${k} visible through existing read-only mount: ${seen} after ${Date.now() - t0} ms`);
  }
  // overwrite visibility (cache staleness)
  await disk.putObject("bundles/a/game.js", `export const v="a2";`);
  const t0 = Date.now(); let ok = false;
  for (let i = 0; i < 40 && !ok; i++) { ok = (await sb.exec("archil invalidate-cache /mnt/warehouse >/dev/null 2>&1; cat /mnt/warehouse/bundles/a/game.js")).stdout.includes("a2"); if (!ok) await new Promise((r) => setTimeout(r, 250)); }
  console.log(`overwrite visible: ${ok} after ${Date.now() - t0} ms`);
} finally {
  await sb.stop().catch(() => {}); await sb.delete().catch((e) => console.log(e.message)); await disk.delete().catch((e) => console.log("disk", e.message));
}
