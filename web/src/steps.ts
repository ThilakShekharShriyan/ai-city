// The run as a list of steps, derived from the same state the city renders. Also a plain-English live log.
import type { CityEvent, CityState } from "./state";

export interface Step {
  id: string; label: string; state: "todo" | "active" | "done" | "failed";
  detail?: string; focus?: string; // machine key to select when clicked
  tone?: "amber" | "mint" | "coral" | "ice";
}

const secs = (ms?: number) => `${((ms ?? 0) / 1000).toFixed(1)} s`;

export function stepsOf(s: CityState): Step[] {
  const ms = Object.values(s.machines);
  const role = (r: string) => ms.find((m) => m.role === r);
  const ws = role("workshop"), lab = role("lab"), arcade = role("arcade"), wh = s.warehouse;
  const rivals = ms.filter((m) => m.role === "rival" && !m.slotKey);
  const n = s.styles.length || rivals.length;
  const over = s.status !== "running" && s.status !== "idle";
  const has = (t: string, f?: (e: CityEvent) => boolean) => s.events.some((e) => e.type === t && (!f || f(e)));
  const shipped = new Set(s.artifacts.filter((a) => a.rival).map((a) => a.rival)).size;
  const unit = s.tests.filter((t) => t.suite !== "browser"), browser = s.tests.filter((t) => t.suite === "browser");
  const cp = wh?.checkpoints[0], rw = wh?.rewinds.at(-1), chaos = wh?.chaos[0];
  const forkAvg = rivals.length ? rivals.reduce((a, m) => a + (m.forkMs ?? 0), 0) / rivals.length : 0;
  const vms = ms.filter((m) => m.role !== "warehouse");

  const raw: (Omit<Step, "state"> & { started: boolean; done: boolean; failed?: boolean })[] = [
    { id: "boot", label: "Boot the microVMs", focus: ws?.key, tone: "amber",
      started: s.status !== "idle", done: !!ws && ws.phase !== "booting" && !!lab?.id && !!arcade?.id,
      detail: vms.length ? `${vms.length} Firecracker VMs${wh ? " + 1 Archil disk" : ""}` : undefined },
    { id: "foundation", label: "Workshop agent builds the foundation", focus: ws?.key, tone: "amber",
      started: has("machine.status", (e) => String(e.payload?.text).startsWith("designing")) || !!ws?.actions.length,
      done: s.artifacts.some((a) => a.label === "foundation"),
      detail: ws?.actions.length ? `${ws.actions.length} agent actions · ${Object.keys(ws.files).length} files` : undefined },
    { id: "checkpoint", label: "Checkpoint the Archil disk", focus: "warehouse", tone: "mint",
      started: !!wh?.published.length, done: !!cp,
      detail: cp ? `"${cp.name}" in ${cp.serverMs ?? cp.ms} ms` : undefined },
    { id: "fork", label: `Pause the workshop, fork it ${n ? `×${n}` : ""}`, focus: ws?.key, tone: "ice",
      started: has("machine.status", (e) => String(e.payload?.text).startsWith("forking")), done: n > 0 && rivals.length >= n,
      detail: rivals.length ? `${rivals.length}/${n} forks · ${secs(forkAvg)} each, memory + disk` : undefined },
    { id: "examiner", label: "Examiner seals hidden tests", focus: lab?.key, tone: "mint",
      started: !!s.examiner, done: !!s.examiner && !s.examiner.writing,
      detail: s.examiner && !s.examiner.writing ? `${s.examiner.tests} tests the builders never see` : undefined },
    { id: "build", label: "Rivals build in parallel", focus: rivals[0]?.key, tone: "amber",
      started: rivals.some((m) => m.actions.length > 0 || /^building/.test(m.status)), done: n > 0 && shipped >= n,
      detail: rivals.length ? `${shipped}/${n} builds shipped to the disk` : undefined },
    { id: "lab", label: "Test Lab runs every check", focus: lab?.key, tone: "mint",
      started: unit.length > 0, done: unit.length > 0 && (s.scores.length > 0 || (browser.length > 0 && new Set(unit.map((t) => t.rival)).size >= n)),
      detail: unit.length ? `${unit.filter((t) => t.status === "passed").length}/${unit.length} passed` : undefined },
    { id: "arcade", label: "Arcade plays each game in Chromium", focus: arcade?.key, tone: "amber",
      started: browser.length > 0 || s.frames.length > 0, done: s.scores.length > 0,
      detail: s.frames.length ? `${s.frames.length} frames captured · ${browser.filter((t) => t.status === "passed").length}/${browser.length} passed` : undefined },
    ...(chaos || rw ? [{ id: "rewind", label: rw ? `Rewind ${rw.style}` : `Chaos monkey broke ${chaos!.style}`, tone: "ice" as const,
      focus: ms.find((m) => m.slotKey)?.key ?? ms.find((m) => m.chaos)?.key,
      started: true, done: !!rw, failed: !!rw && !rw.playable,
      detail: rw ? (rw.playable ? `fresh fork in ${rw.forkMs ?? "?"} ms · playable in ${secs(rw.playableMs)}` : `failed: ${rw.error ?? rw.reason}`) : "waiting for the arcade to catch it" }] : []),
    { id: "winner", label: "Score and pick the winner", focus: s.winner?.rival, tone: "amber",
      started: s.scores.length > 0, done: !!s.winner, failed: has("no.winner"),
      detail: s.winner ? `${s.winner.style} wins` : has("no.winner") ? "no rival passed every gate" : undefined },
    { id: "shutdown", label: "Shut every VM down", tone: "mint",
      started: has("machine.retired"), done: s.status === "finished",
      detail: s.usage?.total_usd != null ? `Archil compute: $${s.usage.total_usd.toFixed(3)}` : undefined },
  ];
  return raw.map(({ started, done, failed, ...st }) => ({
    ...st,
    state: failed ? "failed" : done ? "done" : started ? (over ? (s.status === "finished" ? "done" : "failed") : "active") : "todo",
  }));
}

/** One line of plain English per notable event; null for the noisy ones. */
export function narrate(e: CityEvent, s: CityState): { text: string; tone?: string } | null {
  const p = e.payload ?? {};
  const who = () => { const m = s.machines[s.idToKey[e.instance_id ?? ""] ?? ""]; return m ? (m.style ?? (m.role === "workshop" ? "Workshop" : m.role === "lab" ? "Test Lab" : m.role === "arcade" ? "Arcade" : m.key)) : ""; };
  const d = (x: unknown) => String(x ?? "").slice(0, 8);
  switch (e.type) {
    case "run.created": return { text: `Run started: "${p.prompt}"` };
    case "warehouse.created": return { text: `Archil disk created in ${p.ms} ms`, tone: "mint" };
    case "machine.booting": return { text: `Booting ${p.role} microVM` };
    case "machine.ready": return { text: `${p.name} ready in ${p.create_ms} ms` };
    case "machine.network": return p.error ? { text: `${who()} network lock failed`, tone: "coral" } : { text: `${who()} egress locked (${p.policy}) in ${p.ms} ms`, tone: "mint" };
    case "agent.action": return { text: `${who()} · ${p.tool}: ${String(p.summary).slice(0, 70)}` };
    case "artifact.created": return { text: `Bundle ${d(p.digest)} sealed${p.label ? ` (${p.label})` : ""}`, tone: "amber" };
    case "warehouse.published": return { text: `Published ${String(p.path).split("/")[0]} to the disk in ${p.ms} ms`, tone: "mint" };
    case "warehouse.checkpoint": return { text: `Checkpoint "${p.name}" in ${p.server_ms ?? p.ms} ms`, tone: "amber" };
    case "warehouse.branch": return { text: `Branch "${p.name}" in ${p.ms} ms`, tone: "amber" };
    case "warehouse.verified": return { text: `${p.by} read ${d(p.digest)} from the disk: ${p.match ? "digest matches" : "MISMATCH"}`, tone: p.match ? "mint" : "coral" };
    case "examiner.writing": return { text: "Examiner is writing hidden tests" };
    case "examiner.sealed": return { text: `${p.tests} hidden tests sealed in the lab`, tone: "mint" };
    case "machine.forked": return { text: p.replaces ? `Fresh fork of the paused workshop in ${p.fork_ms} ms` : `Forked ${p.style} in ${p.fork_ms} ms`, tone: "ice" };
    case "machine.parked": return { text: "Workshop paused: this moment can be forked again", tone: "ice" };
    case "chaos.injected": return { text: `Chaos monkey broke ${p.style}`, tone: "coral" };
    case "rival.rewound": return p.playable ? { text: `${p.style} rewound: playable in ${secs(p.playable_ms)}`, tone: "ice" } : { text: `${p.style} rewind failed`, tone: "coral" };
    case "score": return { text: `${p.style}: ${Math.round((p.pass_rate ?? 0) * 100)}% of checks${p.gates ? "" : " · gates failed"}`, tone: p.gates ? undefined : "coral" };
    case "winner": return { text: `${p.style} wins`, tone: "amber" };
    case "no.winner": return { text: "No rival passed every gate", tone: "coral" };
    case "share.created": return { text: "Share link created for the winning source" };
    case "usage": return p.total_usd != null ? { text: `Archil compute: $${Number(p.total_usd).toFixed(3)}` } : null;
    case "run.finished": return { text: "Run finished. Every VM is shut down.", tone: "mint" };
    case "run.failed": return { text: `Run failed: ${p.reason}`, tone: "coral" };
    default: return null;
  }
}

export function feedOf(s: CityState, max = 7) {
  const out: { seq: number; at: number; text: string; tone?: string }[] = [];
  for (let i = s.events.length - 1; i >= 0 && out.length < max; i--) {
    const e = s.events[i], line = narrate(e, s);
    if (line) out.push({ seq: e.seq, at: e.elapsed_ms, ...line });
  }
  return out;
}
