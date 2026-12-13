// Public API (port 8787) and a separate, cookie-free preview origin for generated games (port 8788).
// Safe to host publicly: live builds are gated (access codes), rate-limited and budget-capped; replays are open.
import "./env.ts";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { streamSSE } from "hono/streaming";
import { bodyLimit } from "hono/body-limit";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  createRun, getRun, listGallery, eventsSince, bus, failOrphanedRuns, activeRunIds, newRunId, findRunByIdem,
  getOwnerHash, countRunsSince, oldestRunSince, type CityEvent,
} from "./store.ts";
import { knownDigest } from "./store.ts";
import { runCity, cancelRun } from "./orchestrator.ts";
import { pickBackend } from "./machines.ts";
import { getVault } from "./vault.ts";
import { hasModelCredentials, MODEL } from "./agents/llm.ts";
import { warehouseRoutes } from "./warehouse-routes.ts";
import {
  LIMITS, accessMode, buildsDisabled, codeAccepted, isPublic, newOwnerToken, ownerMatches, ownerHashesFrom, clientIp,
  ipRetryAfter, recordIpStart, acquireSse, validateRunBody, appCsp, PREVIEW_CSP, sha256Hex,
} from "./security.ts";

const API_PORT = Number(process.env.PORT ?? 8787);
const PREVIEW_PORT = Number(process.env.PREVIEW_PORT ?? 8788);
const PREVIEW_ORIGIN = (process.env.PREVIEW_ORIGIN ?? `http://localhost:${PREVIEW_PORT}`).replace(/\/$/, "");
const APP_ORIGIN = (process.env.AI_CITY_APP_ORIGIN ?? "").replace(/\/$/, ""); // who may frame the preview
const HEX64 = /^[0-9a-f]{64}$/;
const RUN_ID = /^run_[0-9a-z]{6,40}$/;
const DAY = 86_400_000;

// One sandbox call failing (e.g. a VM deleted underneath us) must fail that run, never take down the server.
process.on("unhandledRejection", (e: any) => console.error("[unhandled]", e?.name ?? "", e?.message ?? e));

const orphaned = failOrphanedRuns();
const backend = pickBackend();
backend.cleanup(activeRunIds())
  .then((n) => console.log(`[startup] ${orphaned} orphaned runs marked failed, ${n} leftover machines removed`))
  .catch((e) => console.warn("[startup] cleanup failed:", e.message));
if (isPublic() && backend.kind === "local" && process.env.AI_CITY_FIXTURE !== "1") {
  console.warn("[startup] WARNING: public mode without ARCHIL_API_KEY: live builds are refused (they would run on this host)");
}
console.log(`[startup] live builds: ${buildsDisabled() ? "DISABLED (kill switch)" : accessMode()}; limits ${JSON.stringify({
  concurrent: LIMITS.maxConcurrent, perDay: LIMITS.maxRunsPerDay, perIpHour: LIMITS.perIpPerHour })}`);

const app = new Hono();

// Security headers on everything the API/app serves.
app.use("*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Frame-Options", "DENY");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  if (isPublic()) c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  if (c.req.path.startsWith("/api/")) c.header("Cache-Control", c.res.headers.get("Cache-Control") ?? "no-store");
});

const tooMany = (c: any, error: string, retryAfterS: number) => {
  c.header("Retry-After", String(Math.max(1, Math.ceil(retryAfterS))));
  return c.json({ error }, 429);
};

app.get("/api/config", async (c) => {
  const vault = await getVault().catch(() => null);
  return c.json({
    backend: backend.kind, vault: vault?.label ?? "unavailable", live: await hasModelCredentials(), model: MODEL,
    preview_origin: PREVIEW_ORIGIN, rivals: Number(process.env.RIVALS ?? 4),
    access: buildsDisabled() ? "closed" : accessMode(),
    builds_disabled: buildsDisabled(),
    limits: { max_concurrent: LIMITS.maxConcurrent, max_runs_per_day: LIMITS.maxRunsPerDay, per_ip_per_hour: LIMITS.perIpPerHour,
              prompt_max: LIMITS.promptMax },
  });
});

app.post(
  "/api/runs",
  bodyLimit({ maxSize: LIMITS.bodyBytes, onError: (c) => c.json({ error: `body larger than ${LIMITS.bodyBytes} bytes` }, 413) }),
  async (c) => {
    if (buildsDisabled()) return c.json({ error: "live builds are paused right now; replays are open" }, 503);
    // Never run model-written commands on this host for the public: public live builds need real microVMs.
    if (isPublic() && backend.kind === "local" && process.env.AI_CITY_FIXTURE !== "1") {
      return c.json({ error: "live builds are unavailable: this server has no Archil backend configured" }, 503);
    }
    const mode = accessMode();
    if (mode === "closed") return c.json({ error: "live builds are invite-only; replays are open" }, 403);
    if (mode === "code" && !codeAccepted(c.req.header("x-access-code"))) return c.json({ error: "a valid access code is required for live builds" }, 403);
    if (!(c.req.header("content-type") ?? "").toLowerCase().startsWith("application/json")) return c.json({ error: "content-type must be application/json" }, 415);

    const raw: unknown = await c.req.json().catch(() => undefined);
    const v = validateRunBody(raw);
    if (!v.ok) return c.json({ error: v.error }, 400);

    const ip = clientIp(c);
    // Idempotency keys are namespaced by caller, so a guessed key can't reveal someone else's run.
    const idem = v.idem ? sha256Hex(`${ip}\n${v.idem}`) : undefined;
    if (idem) {
      const existing = findRunByIdem(idem);
      if (existing) return c.json({ run: existing }); // a retry: never re-issue the owner token
    }

    // Spend limits, cheapest check first.
    const ipWait = ipRetryAfter(ip);
    if (ipWait) return tooMany(c, `limit: ${LIMITS.perIpPerHour} live builds per hour per visitor`, ipWait);
    if (activeRunIds().size >= LIMITS.maxConcurrent) return tooMany(c, `the city is busy: ${LIMITS.maxConcurrent} builds already running. Try again in a few minutes`, 120);
    const since = Date.now() - DAY;
    if (countRunsSince(since) >= LIMITS.maxRunsPerDay) {
      const oldest = oldestRunSince(since) ?? Date.now();
      return tooMany(c, `the daily build budget (${LIMITS.maxRunsPerDay}) is used up; replays are open`, (oldest + DAY - Date.now()) / 1000);
    }

    const id = newRunId();
    const owner = newOwnerToken();
    const run = createRun(id, v.prompt, backend.kind, idem, owner.hash);
    if (run.id !== id) return c.json({ run }); // lost an idempotency race to a concurrent request
    recordIpStart(ip);
    const opts: Parameters<typeof runCity>[2] & { chaos?: string } = { rivals: v.rivals, ...(v.chaos ? { chaos: v.chaos } : {}) };
    runCity(id, v.prompt, opts).catch((e) => console.error(`[run ${id}]`, e));
    return c.json({ run, owner_token: owner.token });
  },
);

// Gallery: finished runs with a winner, plus the caller's own runs (proved by owner tokens).
app.get("/api/runs", (c) => c.json({ runs: listGallery(ownerHashesFrom(c.req.header("x-owner-tokens"))) }));

app.get("/api/runs/:id", (c) => {
  const id = c.req.param("id");
  const run = RUN_ID.test(id) ? getRun(id) : undefined;
  return run ? c.json({ run }) : c.json({ error: "not found" }, 404);
});

app.post("/api/runs/:id/cancel", (c) => {
  const id = c.req.param("id");
  const run = RUN_ID.test(id) ? getRun(id) : undefined;
  if (!run) return c.json({ error: "not found" }, 404);
  const hash = getOwnerHash(id);
  // Runs started from the CLI have no owner; only an open (local dev) server lets anyone cancel those.
  const allowed = hash ? ownerMatches(c.req.header("x-owner-token"), hash) : accessMode() === "open";
  if (!allowed) return c.json({ error: "only the person who started this run can cancel it" }, 403);
  cancelRun(id);
  return c.json({ ok: true });
});

// Full history, for replay. ?source=vault reads the append-only log from the Archil disk instead of SQLite.
app.get("/api/runs/:id/replay", async (c) => {
  const id = c.req.param("id");
  if (!RUN_ID.test(id)) return c.json({ error: "not found" }, 404);
  if (c.req.query("source") === "vault") {
    if (!getRun(id)) return c.json({ error: "not found" }, 404); // unknown ids never reach Archil
    const bytes = await (await getVault()).get(`runs/${id}/events.jsonl`);
    if (!bytes) return c.json({ error: "no log on the vault for this run" }, 404);
    const events = new TextDecoder().decode(bytes).split("\n").filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    return c.json({ run: getRun(id) ?? null, events, source: "vault" });
  }
  return c.json({ run: getRun(id) ?? null, events: eventsSince(id, 0), source: "sqlite" });
});

// Live events. Resumes after Last-Event-ID (or ?after=) so a refresh never duplicates or skips.
app.get("/api/runs/:id/events", (c) => {
  const id = c.req.param("id");
  if (!RUN_ID.test(id) || !getRun(id)) return c.json({ error: "not found" }, 404);
  const release = acquireSse(clientIp(c));
  if (!release) return tooMany(c, "too many live connections; close other tabs and retry", 30);
  const after = Number(c.req.header("Last-Event-ID") ?? c.req.query("after") ?? 0) || 0;
  return streamSSE(c, async (stream) => {
    let last = after;
    const queue: CityEvent[] = [];
    let wake: (() => void) | null = null;
    const onEvent = (e: CityEvent) => { queue.push(e); wake?.(); };
    bus.on(`run:${id}`, onEvent);
    stream.onAbort(() => { bus.off(`run:${id}`, onEvent); release(); wake?.(); });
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
      release();
    }
  }, async (_err, stream) => { release(); await stream.close?.(); });
});

app.get("/api/runs/:id/frames/:digest/:name", async (c) => {
  const { id, digest, name } = c.req.param();
  if (!RUN_ID.test(id) || !HEX64.test(digest) || !/^frame-\d\.png$/.test(name)) return c.body(null, 400);
  if (!getRun(id)) return c.body(null, 404);
  const png = await (await getVault()).get(`runs/${id}/frames/${digest}/${name}`);
  if (!png) return c.body(null, 404);
  return c.body(png as any, 200, { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" });
});

// Read-only warehouse browsing (files, digests, branches). Readable by run id like replay; the guard keeps
// unknown ids from ever reaching the Archil API.
const warehouseGuard = async (c: any, next: () => Promise<void>) => {
  const id = c.req.param("id");
  if (!RUN_ID.test(id) || !getRun(id)) return c.json({ error: "no such run" }, 404);
  await next();
};
app.use("/api/runs/:id/warehouse", warehouseGuard);
app.use("/api/runs/:id/warehouse/*", warehouseGuard);
app.route("/", warehouseRoutes);

app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

// Built web app (after `npm run build`), if present.
const DIST = resolve(import.meta.dirname, "../web/dist");
const TYPES: Record<string, string> = {
  ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".json": "application/json", ".html": "text/html; charset=utf-8",
};
app.get("*", async (c) => {
  const path = c.req.path === "/" ? "/index.html" : c.req.path;
  if (path.includes("..") || path.includes("\0")) return c.body(null, 400);
  for (const p of [path, "/index.html"]) {
    const full = resolve(DIST, "." + p);
    if (!full.startsWith(DIST + "/")) return c.body(null, 400);
    try {
      const body = await readFile(full);
      const ext = p.slice(p.lastIndexOf("."));
      const headers: Record<string, string> = { "content-type": TYPES[ext] ?? "application/octet-stream" };
      if (ext === ".html") headers["content-security-policy"] = appCsp(PREVIEW_ORIGIN);
      if (p.startsWith("/assets/")) headers["cache-control"] = "public, max-age=31536000, immutable";
      return c.body(body as any, 200, headers);
    } catch { /* try next */ }
  }
  return c.text("AI City API. Run the web app with `npm run web`.", 404);
});

// Preview origin: generated games only. No cookies, no API, strict CSP, served by digest.
const preview = new Hono();
preview.get("/a/:digest/play.html", async (c) => {
  const digest = c.req.param("digest");
  if (!HEX64.test(digest)) return c.body(null, 400);
  if (!knownDigest(digest)) return c.body(null, 404); // unknown digests never reach Archil
  const html = await (await getVault()).get(`artifacts/${digest}/play.html`);
  if (!html) return c.body(null, 404);
  return c.body(html as any, 200, {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": APP_ORIGIN ? PREVIEW_CSP.replace("frame-ancestors *", `frame-ancestors ${APP_ORIGIN}`) : PREVIEW_CSP,
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cross-origin-resource-policy": "cross-origin",
    "cache-control": "public, max-age=31536000, immutable",
  });
});
preview.all("*", (c) => c.body(null, 404));

// Local dev listens on loopback only (it can run agent code on this machine); a deployment sets AI_CITY_HOST=0.0.0.0.
const HOST = process.env.AI_CITY_HOST ?? "127.0.0.1";
serve({ fetch: app.fetch, port: API_PORT, hostname: HOST }, () => console.log(`AI City API on http://${HOST}:${API_PORT} (backend: ${backend.kind})`));
serve({ fetch: preview.fetch, port: PREVIEW_PORT, hostname: HOST }, () => console.log(`Preview origin on ${PREVIEW_ORIGIN}`));
