// Headless run from the terminal: npm run city -- "a neon breakout where bricks fight back"
import "../server/env.ts";
import { randomUUID } from "node:crypto";
import { createRun, bus, failOrphanedRuns, activeRunIds, type CityEvent } from "../server/store.ts";
import { runCity } from "../server/orchestrator.ts";
import { pickBackend } from "../server/machines.ts";

const prompt = process.argv.slice(2).join(" ") || "neon snake";
failOrphanedRuns();
const backend = pickBackend();
const cleaned = await backend.cleanup(activeRunIds());
if (cleaned) console.log(`cleaned up ${cleaned} leftover machines`);

const id = `run_${Date.now().toString(36)}${randomUUID().slice(0, 4)}`;
createRun(id, prompt, backend.kind);
const names = new Map<string, string>();
bus.on(`run:${id}`, (e: CityEvent) => {
  const p = e.payload as any;
  if (e.type.startsWith("machine.") && p.name && e.instance_id) names.set(e.instance_id, p.name);
  if (p.id && p.name) names.set(p.id, p.name);
  const who = e.instance_id ? (names.get(e.instance_id) ?? e.instance_id) : "city";
  const t = `${(e.elapsed_ms / 1000).toFixed(1).padStart(6)}s`;
  const brief = JSON.stringify(p).slice(0, 160);
  console.log(`${t}  #${String(e.seq).padStart(3)}  ${e.type.padEnd(16)} ${who.padEnd(22)} ${brief}`);
});
await runCity(id, prompt);
console.log(`\nrun ${id} done`);
