// Read-only browsing of a run's warehouse disk, for the inspector: list files, read one file (as text,
// never rendered), list the disk's real branches. Mounted by server/index.ts at /api/runs/:id/warehouse.
import { Hono } from "hono";
import { createHash } from "node:crypto";
import { findWarehouse, type Warehouse } from "./warehouse.ts";
import { getRun } from "./store.ts";

const KEY_RE = /^(foundation|bundles\/[0-9a-f]{64})\/(index\.html|style\.css|game\.js|main\.js|DIGEST)$/;
const cache = new Map<string, { wh: Warehouse | null; at: number }>();

async function lookup(runId: string) {
  const hit = cache.get(runId);
  if (hit && Date.now() - hit.at < 60_000) return hit.wh;
  const wh = await findWarehouse(runId).catch(() => null);
  cache.set(runId, { wh, at: Date.now() });
  return wh;
}

export const warehouseRoutes = new Hono();

const listing = new Map<string, { files: any[]; branches: any; at: number }>();

warehouseRoutes.get("/api/runs/:id/warehouse", async (c) => {
  const id = c.req.param("id");
  if (!/^run_[a-z0-9]+$/.test(id) || !getRun(id)) return c.json({ error: "no such run" }, 404);
  const wh = await lookup(id);
  if (!wh) return c.json({ error: "this run's warehouse has been cleaned up" }, 410);
  // Listing is cached briefly so repeated requests can't hammer the Archil API.
  const hit = listing.get(id);
  const fresh = hit && Date.now() - hit.at < 10_000 ? hit : null;
  const [files, branches] = fresh ? [fresh.files, fresh.branches] : await Promise.all([wh.list(), wh.branches()]);
  if (!fresh) { if (listing.size > 500) listing.clear(); listing.set(id, { files, branches, at: Date.now() }); }
  return c.json({
    disk: wh.name, id: wh.id, kind: wh.kind,
    files: files.filter((f) => KEY_RE.test(f.key)).sort((a, b) => a.key.localeCompare(b.key)),
    branches,
  });
});

warehouseRoutes.get("/api/runs/:id/warehouse/file", async (c) => {
  const id = c.req.param("id");
  const key = c.req.query("key") ?? "";
  if (!/^run_[a-z0-9]+$/.test(id) || !KEY_RE.test(key)) return c.json({ error: "bad request" }, 400);
  const wh = await lookup(id);
  if (!wh) return c.json({ error: "this run's warehouse has been cleaned up" }, 410);
  const body = await wh.read(key);
  if (!body) return c.json({ error: "not found" }, 404);
  const text = new TextDecoder().decode(body.slice(0, 256 * 1024));
  return c.json({ key, bytes: body.byteLength, sha256: createHash("sha256").update(body).digest("hex"), text },
    200, { "cache-control": "no-store", "x-content-type-options": "nosniff" });
});
