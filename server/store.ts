// Run history: SQLite on the host (fast queries, SSE resume) mirrored to the vault's
// append-only events.jsonl (replay with every VM off, from any machine).
import { DatabaseSync } from "node:sqlite";
import { EventEmitter } from "node:events";
import { mkdirSync } from "node:fs";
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

export const bus = new EventEmitter();
bus.setMaxListeners(1000);

const seqs = new Map<string, number>();
const starts = new Map<string, number>();
// One ordered mirror queue per run, so the vault log keeps sequence order without blocking the run.
const mirrors = new Map<string, Promise<void>>();

export function createRun(id: string, prompt: string, backend: string, idem?: string): RunRow {
  if (idem) {
    const existing = db.prepare("SELECT * FROM runs WHERE idem = ?").get(idem) as RunRow | undefined;
    if (existing) return existing;
  }
  const now = Date.now();
  db.prepare("INSERT INTO runs (id, prompt, idem, status, backend, created_at) VALUES (?,?,?,?,?,?)")
    .run(id, prompt, idem ?? null, "running", backend, now);
  starts.set(id, now);
  seqs.set(id, 0);
  return getRun(id)!;
}

export function getRun(id: string) {
  return db.prepare("SELECT * FROM runs WHERE id = ?").get(id) as RunRow | undefined;
}

export function listRuns(limit = 30) {
  return db.prepare("SELECT * FROM runs ORDER BY created_at DESC LIMIT ?").all(limit) as unknown as RunRow[];
}

export function updateRun(id: string, fields: Partial<Pick<RunRow, "status" | "winner" | "share_url">>) {
  for (const [k, v] of Object.entries(fields)) db.prepare(`UPDATE runs SET ${k} = ? WHERE id = ?`).run(v ?? null, id);
}

export function activeRunIds() {
  return new Set((db.prepare("SELECT id FROM runs WHERE status = 'running'").all() as { id: string }[]).map((r) => r.id));
}

/** Runs left "running" by a crashed server are marked failed at startup. */
export function failOrphanedRuns() {
  return db.prepare("UPDATE runs SET status = 'failed' WHERE status = 'running'").run().changes;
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
