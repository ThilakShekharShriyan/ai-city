// Public API (port 8787) and a separate, cookie-free preview origin for generated games (port 8788).
import "./env.ts";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { streamSSE } from "hono/streaming";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createRun, getRun, listRuns, eventsSince, bus, failOrphanedRuns, activeRunIds, type CityEvent } from "./store.ts";
import { runCity, cancelRun } from "./orchestrator.ts";
import { pickBackend } from "./machines.ts";
import { getVault } from "./vault.ts";
import { hasModelCredentials, MODEL } from "./agents/llm.ts";

const API_PORT = Number(process.env.PORT ?? 8787);
const PREVIEW_PORT = Number(process.env.PREVIEW_PORT ?? 8788);
const PREVIEW_ORIGIN = process.env.PREVIEW_ORIGIN ?? `http://localhost:${PREVIEW_PORT}`;
const HEX64 = /^[0-9a-f]{64}$/;

const orphaned = failOrphanedRuns();
const backend = pickBackend();
backend.cleanup(activeRunIds())
  .then((n) => console.log(`[startup] ${orphaned} orphaned runs marked failed, ${n} leftover machines removed`))
  .catch((e) => console.warn("[startup] cleanup failed:", e.message));

const app = new Hono();

app.get("/api/config", async (c) => {
  const vault = await getVault().catch(() => null);
  return c.json({
    backend: backend.kind, vault: vault?.label ?? "unavailable", live: await hasModelCredentials(), model: MODEL,
    preview_origin: PREVIEW_ORIGIN, rivals: Number(process.env.RIVALS ?? 3),
  });
});

app.post("/api/runs", async (c) => {
  const body: any = await c.req.json().catch(() => ({}));
  const prompt = String(body.prompt ?? "").trim().slice(0, 300);
  if (!prompt) return c.json({ error: "prompt is required" }, 400);
  const idem = typeof body.idempotencyKey === "string" ? body.idempotencyKey.slice(0, 80) : undefined;
  const id = `run_${Date.now().toString(36)}${randomUUID().slice(0, 4)}`;
  const run = createRun(id, prompt, backend.kind, idem);
  if (run.id === id) {
    runCity(id, prompt, { rivals: body.rivals }).catch((e) => console.error(`[run ${id}]`, e));
  }
  return c.json({ run });
});

app.get("/api/runs", (c) => c.json({ runs: listRuns() }));

app.get("/api/runs/:id", (c) => {
  const run = getRun(c.req.param("id"));
  return run ? c.json({ run }) : c.json({ error: "not found" }, 404);
});

app.post("/api/runs/:id/cancel", (c) => {
  cancelRun(c.req.param("id"));
  return c.json({ ok: true });
});

// Full history, for replay. ?source=vault reads the append-only log from the Archil disk instead of SQLite.
app.get("/api/runs/:id/replay", async (c) => {
  const id = c.req.param("id");
  if (c.req.query("source") === "vault") {
    const bytes = await (await getVault()).get(`runs/${id}/events.jsonl`);
    if (!bytes) return c.json({ error: "no log on the vault for this run" }, 404);
    const events = new TextDecoder().decode(bytes).split("\n").filter(Boolean).map((l) => JSON.parse(l));
    return c.json({ run: getRun(id) ?? null, events, source: "vault" });
  }
  return c.json({ run: getRun(id) ?? null, events: eventsSince(id, 0), source: "sqlite" });
});

// Live events. Resumes after Last-Event-ID (or ?after=) so a refresh never duplicates or skips.
app.get("/api/runs/:id/events", (c) => {
  const id = c.req.param("id");
  const after = Number(c.req.header("Last-Event-ID") ?? c.req.query("after") ?? 0) || 0;
  return streamSSE(c, async (stream) => {
    let last = after;
    const queue: CityEvent[] = [];
    let wake: (() => void) | null = null;
    const onEvent = (e: CityEvent) => { queue.push(e); wake?.(); };
    bus.on(`run:${id}`, onEvent);
    stream.onAbort(() => { bus.off(`run:${id}`, onEvent); wake?.(); });
    try {
      for (const e of eventsSince(id, last)) {
        await stream.writeSSE({ id: String(e.seq), event: "city", data: JSON.stringify(e) });
        last = e.seq;
      }
      while (!stream.aborted) {
        if (queue.length === 0) {
          await Promise.race([new Promise<void>((r) => (wake = r)), stream.sleep(15000)]);
          wake = null;
          if (queue.length === 0) { await stream.writeSSE({ event: "ping", data: "" }); continue; }
        }
        const e = queue.shift()!;
        if (e.seq <= last) continue;
        await stream.writeSSE({ id: String(e.seq), event: "city", data: JSON.stringify(e) });
        last = e.seq;
      }
    } finally {
      bus.off(`run:${id}`, onEvent);
    }
  });
});

app.get("/api/runs/:id/frames/:digest/:name", async (c) => {
  const { id, digest, name } = c.req.param();
  if (!HEX64.test(digest) || !/^frame-\d\.png$/.test(name)) return c.body(null, 400);
  const png = await (await getVault()).get(`runs/${id}/frames/${digest}/${name}`);
  if (!png) return c.body(null, 404);
  return c.body(png as any, 200, { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" });
});

// Built web app (after `npm run build`), if present.
app.get("*", async (c) => {
  const path = c.req.path === "/" ? "/index.html" : c.req.path;
  if (path.includes("..")) return c.body(null, 400);
  const dist = resolve(import.meta.dirname, "../web/dist");
  for (const p of [path, "/index.html"]) {
    try {
      const body = await readFile(resolve(dist, "." + p));
      const type = p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : p.endsWith(".svg") ? "image/svg+xml" : "text/html";
      return c.body(body as any, 200, { "content-type": type });
    } catch { /* try next */ }
  }
  return c.text("AI City API. Run the web app with `npm run web`.", 404);
});

// Preview origin: generated games only. No cookies, no API, strict CSP, served by digest.
const preview = new Hono();
preview.get("/a/:digest/play.html", async (c) => {
  const digest = c.req.param("digest");
  if (!HEX64.test(digest)) return c.body(null, 400);
  const html = await (await getVault()).get(`artifacts/${digest}/play.html`);
  if (!html) return c.body(null, 404);
  return c.body(html as any, 200, {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": "default-src 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-ancestors *",
    "x-content-type-options": "nosniff",
    "cross-origin-resource-policy": "cross-origin",
    "cache-control": "public, max-age=31536000, immutable",
  });
});

serve({ fetch: app.fetch, port: API_PORT }, () => console.log(`AI City API on http://localhost:${API_PORT} (backend: ${backend.kind})`));
serve({ fetch: preview.fetch, port: PREVIEW_PORT }, () => console.log(`Preview origin on ${PREVIEW_ORIGIN}`));
