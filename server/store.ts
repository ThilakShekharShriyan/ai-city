// Run history: SQLite on the host (fast queries, SSE resume) mirrored to the vault's
// append-only events.jsonl (replay with every VM off, from any machine).
import { DatabaseSync } from "node:sqlite";
import { EventEmitter } from "node:events";
import { mkdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { getVault } from "./vault.ts";

mkdirSync("data", { recursive: true });
const db = new DatabaseSync("data/ai-city.db");
db.exec(`
  CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY, prompt TEXT NOT NULL, idem TEXT UNIQUE, status TEXT NOT NULL,
    backend TEXT NOT NULL, created_at INTEGER NOT NULL, winner TEXT, share_url TEXT
  );
  CREATE TABLE IF NOT EXISTS events (
    run_id TEXT NOT NULL, seq INTEGER NOT NULL, elapsed_ms INTEGER NOT NULL, type TEXT NOT NULL,
    instance_id TEXT, payload TEXT NOT NULL, PRIMARY KEY (run_id, seq)
  );
`);
// Migration: owner_hash = sha256 of the owner token returned once at creation (the token itself is never stored).
if (!(db.prepare("PRAGMA table_info(runs)").all() as { name: string }[]).some((c) => c.name === "owner_hash")) {
  db.exec("ALTER TABLE runs ADD COLUMN owner_hash TEXT");
}
// Migration: pid of the process driving the run, so a second process (a CLI run, the preflight) never
// mistakes another live process's runs for orphans and deletes their sandboxes.
if (!(db.prepare("PRAGMA table_info(runs)").all() as { name: string }[]).some((c) => c.name === "pid")) {
  db.exec("ALTER TABLE runs ADD COLUMN pid INTEGER");
}
db.exec("CREATE INDEX IF NOT EXISTS runs_created ON runs (created_at)");

export interface CityEvent {
  run_id: string;
  seq: number;
  elapsed_ms: number;
  type: string;
  instance_id?: string | null;
  payload: Record<string, unknown>;
}

export interface RunRow {
  id: string; prompt: string; status: string; backend: string; created_at: number;
  winner: string | null; share_url: string | null;
}
/** Internal row, including fields that must never leave the server. */
interface RunRecord extends RunRow { idem: string | null; owner_hash: string | null }

/** The public shape of a run: no idempotency key, no owner hash. */
export function publicRun(r: RunRow | RunRecord): RunRow {
  return { id: r.id, prompt: r.prompt, status: r.status, backend: r.backend, created_at: r.created_at,
           winner: r.winner ?? null, share_url: r.share_url ?? null };
}

const B36 = "0123456789abcdefghijklmnopqrstuvwxyz";
/** Unguessable run id: a time prefix for sorting plus 16 random base36 chars (~82 bits). */
export function newRunId() {
  const bytes = randomBytes(16);
  let rand = "";
  for (const b of bytes) rand += B36[b % 36];
  return `run_${Date.now().toString(36)}${rand}`;
}

export const bus = new EventEmitter();
bus.setMaxListeners(1000);

const seqs = new Map<string, number>();
const starts = new Map<string, number>();
// One ordered mirror queue per run, so the vault log keeps sequence order without blocking the run.
const mirrors = new Map<string, Promise<void>>();

export function findRunByIdem(idem: string): RunRow | undefined {
  const r = db.prepare("SELECT * FROM runs WHERE idem = ?").get(idem) as RunRecord | undefined;
  return r ? publicRun(r) : undefined;
}

export function createRun(id: string, prompt: string, backend: string, idem?: string, ownerHash?: string): RunRow {
  if (idem) {
    const existing = findRunByIdem(idem);
    if (existing) return existing;
  }
  const now = Date.now();
  db.prepare("INSERT INTO runs (id, prompt, idem, status, backend, created_at, owner_hash, pid) VALUES (?,?,?,?,?,?,?,?)")
    .run(id, prompt, idem ?? null, "running", backend, now, ownerHash ?? null, process.pid);
  starts.set(id, now);
  seqs.set(id, 0);
  return getRun(id)!;
}

export function getRun(id: string): RunRow | undefined {
  const r = db.prepare("SELECT * FROM runs WHERE id = ?").get(id) as RunRecord | undefined;
  return r ? publicRun(r) : undefined;
}

/** sha256 owner hash of a run, for constant-time comparison by the API. Server-side only. */
export function getOwnerHash(id: string): string | null {
  const r = db.prepare("SELECT owner_hash FROM runs WHERE id = ?").get(id) as { owner_hash: string | null } | undefined;
  return r?.owner_hash ?? null;
}

export function listRuns(limit = 30): RunRow[] {
  return (db.prepare("SELECT * FROM runs ORDER BY created_at DESC LIMIT ?").all(limit) as unknown as RunRecord[]).map(publicRun);
}

/** Public gallery: finished runs with a winner, plus the caller's own runs (by owner hash). */
export function listGallery(ownerHashes: string[], limit = 30): RunRow[] {
  const hashes = ownerHashes.slice(0, 20);
  const own = hashes.length ? ` OR owner_hash IN (${hashes.map(() => "?").join(",")})` : "";
  return (db.prepare(`SELECT * FROM runs WHERE (status = 'finished' AND winner IS NOT NULL)${own} ORDER BY created_at DESC LIMIT ?`)
    .all(...hashes, limit) as unknown as RunRecord[]).map(publicRun);
}

/** Runs started since a timestamp (for the rolling daily budget). */
export function countRunsSince(ts: number): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM runs WHERE created_at >= ?").get(ts) as { n: number }).n;
}

/** Oldest run start inside the window, for a retry-after hint. */
export function oldestRunSince(ts: number): number | null {
  return (db.prepare("SELECT MIN(created_at) AS t FROM runs WHERE created_at >= ?").get(ts) as { t: number | null }).t;
}

export function updateRun(id: string, fields: Partial<Pick<RunRow, "status" | "winner" | "share_url">>) {
  for (const [k, v] of Object.entries(fields)) db.prepare(`UPDATE runs SET ${k} = ? WHERE id = ?`).run(v ?? null, id);
}

export function activeRunIds() {
  return new Set((db.prepare("SELECT id FROM runs WHERE status = 'running'").all() as { id: string }[]).map((r) => r.id));
}

function alive(pid: number) {
  try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; }
}

/** Runs left "running" by a process that has died are marked failed. Runs another live process is driving are left alone. */
export function failOrphanedRuns() {
  const rows = db.prepare("SELECT id, pid FROM runs WHERE status = 'running'").all() as { id: string; pid: number | null }[];
  const dead = rows.filter((r) => r.pid !== process.pid && (r.pid == null || !alive(r.pid)));
  const mark = db.prepare("UPDATE runs SET status = 'failed' WHERE id = ? AND status = 'running'");
  for (const r of dead) mark.run(r.id);
  return dead.length;
}

export function emit(runId: string, type: string, payload: Record<string, unknown> = {}, instanceId?: string): CityEvent {
  if (!seqs.has(runId)) {
    const row = db.prepare("SELECT MAX(seq) AS s FROM events WHERE run_id = ?").get(runId) as { s: number | null };
    seqs.set(runId, row.s ?? 0);
    starts.set(runId, getRun(runId)?.created_at ?? Date.now());
  }
  const seq = seqs.get(runId)! + 1;
  seqs.set(runId, seq);
  const ev: CityEvent = { run_id: runId, seq, elapsed_ms: Date.now() - starts.get(runId)!, type,
                          instance_id: instanceId ?? null, payload };
  // Persist before streaming, so a refresh always reconstructs what the browser saw.
  db.prepare("INSERT INTO events (run_id, seq, elapsed_ms, type, instance_id, payload) VALUES (?,?,?,?,?,?)")
    .run(runId, seq, ev.elapsed_ms, type, ev.instance_id ?? null, JSON.stringify(payload));
  bus.emit(`run:${runId}`, ev);
  const prev = mirrors.get(runId) ?? Promise.resolve();
  mirrors.set(runId, prev.then(async () => {
    try { await (await getVault()).append(`runs/${runId}/events.jsonl`, JSON.stringify(ev) + "\n"); }
    catch (e) { console.warn(`[vault] append failed for ${runId}#${seq}:`, (e as Error).message); }
  }));
  return ev;
}

export async function flushMirror(runId: string) { await mirrors.get(runId); }

export function eventsSince(runId: string, afterSeq = 0): CityEvent[] {
  const rows = db.prepare("SELECT * FROM events WHERE run_id = ? AND seq > ? ORDER BY seq").all(runId, afterSeq) as any[];
  return rows.map((r) => ({ ...r, payload: JSON.parse(r.payload) }));
}

/** True if this server produced a bundle with this digest (an artifact.created event). Cached, misses included. */
const digestCache = new Map<string, boolean>();
export function knownDigest(digest: string): boolean {
  const hit = digestCache.get(digest);
  if (hit !== undefined) return hit;
  const row = db.prepare("select 1 from events where type = 'artifact.created' and payload like ? limit 1").get(`%"digest":"${digest}"%`);
  const ok = !!row;
  if (digestCache.size > 5000) digestCache.clear();
  digestCache.set(digest, ok);
  return ok;
}
