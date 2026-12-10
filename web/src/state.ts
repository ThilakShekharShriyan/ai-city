// Turns the event stream into city state. The live view and replay share this reducer,
// so a replay renders exactly what the live run rendered.

export interface CityEvent {
  run_id: string;
  seq: number;
  elapsed_ms: number;
  type: string;
  instance_id?: string | null;
  payload: any;
}

export type Phase = "off" | "booting" | "ready" | "working" | "done" | "failed" | "retired" | "parked";

export interface MachineView {
  key: string;            // machine name (stable across booting -> ready)
  id?: string;            // sandbox id once ready
  role: "workshop" | "rival" | "lab" | "arcade";
  phase: Phase;
  status: string;
  style?: string;
  image?: string;
  vcpu?: number;
  memMiB?: number;
  kernel?: string;
  createMs?: number;
  forkMs?: number;
  forkedFrom?: string;
  bornAt: number;          // elapsed ms, for spawn animation
  actions: { at: number; tool: string; summary: string }[];
  files: Record<string, number>;
  usd?: number | null;
  note?: string;
}

export interface TestView { at: number; digest: string; rival: string; suite: string; name: string; status: string; message?: string; ms?: number }
export interface Parcel { seq: number; at: number; from: string; to: string; digest: string; rival?: string }
export interface Frame { digest: string; rival: string; frame: string; url: string; at: number }
export interface Score { rival: string; style: string; digest: string; gates: boolean; pass_rate: number; contract: any; hidden: any; browser: any; critic: any }

export interface CityState {
  runId?: string;
  prompt?: string;
  mode?: string;
  backend?: string;
  vault?: string;
  styles: string[];
  machines: Record<string, MachineView>;
  idToKey: Record<string, string>;
  parcels: Parcel[];
  tests: TestView[];
  frames: Frame[];
  scores: Score[];
  artifacts: { digest: string; rival?: string; label?: string; attempt?: number; at: number }[];
  examiner?: { tests: number; note?: string; writing?: boolean };
  winner?: Score & { play_url?: string };
  share?: string;
  usage?: { total_usd: number | null };
  status: "idle" | "running" | "finished" | "failed" | "cancelled";
  headline: string;
  error?: string;
  events: CityEvent[];
  now: number;
}

export const initialState = (): CityState => ({
  styles: [], machines: {}, idToKey: {}, parcels: [], tests: [], frames: [], scores: [], artifacts: [],
  status: "idle", headline: "Describe a game. The city will build it.", events: [], now: 0,
});

const keyOf = (s: CityState, id?: string | null) => (id ? s.idToKey[id] ?? id : undefined);

function touch(s: CityState, key: string | undefined, patch: Partial<MachineView>) {
  if (!key || !s.machines[key]) return;
  s.machines[key] = { ...s.machines[key], ...patch };
}

export function reduce(prev: CityState, e: CityEvent): CityState {
  if (prev.events.length && e.seq <= prev.events[prev.events.length - 1].seq) return prev; // dedupe on resume
  const s: CityState = { ...prev, machines: { ...prev.machines }, idToKey: { ...prev.idToKey },
                         events: [...prev.events, e], now: e.elapsed_ms };
  const p = e.payload ?? {};
  const key = keyOf(s, e.instance_id);

  switch (e.type) {
    case "run.created":
      Object.assign(s, { runId: e.run_id, prompt: p.prompt, mode: p.mode, backend: p.backend, vault: p.vault,
                         styles: p.styles ?? [], status: "running", headline: "Booting the city…" });
      break;
    case "machine.booting":
      s.machines[p.name] = { key: p.name, role: p.role, phase: "booting", status: "booting microVM", image: p.image,
                             vcpu: p.vcpu, memMiB: p.memMiB, bornAt: e.elapsed_ms, actions: [], files: {} };
      break;
    case "machine.ready":
      s.idToKey[p.id] = p.name;
      touch(s, p.name, { id: p.id, phase: "ready", status: "ready", kernel: p.kernel, createMs: p.create_ms });
      break;
    case "machine.status": {
      const working = !/^(ready|done)/.test(p.text);
      touch(s, key, { status: p.text, ...(working ? { phase: "working" as Phase } : p.text === "done" ? { phase: "done" as Phase } : {}) });
      if (p.text.startsWith("forking")) s.headline = `Forking the workshop into ${s.styles.length} rivals…`;
      else if (p.text.startsWith("designing")) s.headline = "The workshop is designing the foundation…";
      else if (p.text.startsWith("building")) s.headline = "Rivals are building in parallel…";
      break;
    }
    case "machine.forked": {
      s.idToKey[p.to] = p.name;
      const parent = s.machines[keyOf(s, p.from)!];
      s.machines[p.name] = { key: p.name, id: p.to, role: "rival", phase: "ready", status: "forked", style: p.style,
                             forkMs: p.fork_ms, forkedFrom: keyOf(s, p.from), bornAt: e.elapsed_ms, actions: [],
                             files: { ...(parent?.files ?? {}) }, vcpu: parent?.vcpu, memMiB: parent?.memMiB,
                             image: parent?.image, kernel: parent?.kernel };
      break;
    }
    case "machine.parked":
      touch(s, key, { phase: "parked", status: "template for the rivals" });
      break;
    case "agent.action":
      touch(s, key, { phase: "working", status: `${p.tool}: ${p.summary}`,
                      actions: [...(s.machines[key!]?.actions ?? []), { at: e.elapsed_ms, tool: p.tool, summary: p.summary }].slice(-200) });
      break;
    case "agent.note":
      touch(s, key, { note: p.text });
      break;
    case "file.changed":
      touch(s, key, { files: { ...(s.machines[key!]?.files ?? {}), [p.path]: p.bytes } });
      break;
    case "artifact.created":
      s.artifacts = [...s.artifacts, { digest: p.digest, rival: p.rival, label: p.label, attempt: p.attempt, at: e.elapsed_ms }];
      break;
    case "examiner.writing":
      s.examiner = { tests: 0, writing: true };
      touch(s, key, { phase: "working", status: "Examiner is writing hidden tests" });
      break;
    case "examiner.sealed":
      s.examiner = { tests: p.tests, note: p.note };
      touch(s, key, { status: p.tests ? `${p.tests} hidden tests sealed` : "no Examiner suite", phase: "ready" });
      break;
    case "parcel.sent":
      s.parcels = [...s.parcels, { seq: e.seq, at: e.elapsed_ms, from: keyOf(s, p.from)!, to: keyOf(s, p.to)!, digest: p.digest, rival: p.rival }];
      if (keyOf(s, p.to)?.startsWith("lab")) s.headline = "The test lab is judging a rival…";
      if (keyOf(s, p.to)?.startsWith("arcade")) s.headline = "The arcade is playing each game in Chromium…";
      break;
    case "test.completed":
      s.tests = [...s.tests, { at: e.elapsed_ms, digest: p.digest, rival: p.rival, suite: p.suite, name: p.name, status: p.status, message: p.message, ms: p.ms }];
      touch(s, key, { phase: "working", status: `${p.suite}: ${p.name}` });
      break;
    case "browser.frame":
      s.frames = [...s.frames, { digest: p.digest, rival: p.rival, frame: p.frame, url: p.url, at: e.elapsed_ms }];
      break;
    case "score":
      s.scores = [...s.scores, p];
      break;
    case "winner":
      s.winner = p;
      s.headline = `${p.style} wins. Press Play.`;
      break;
    case "no.winner":
      s.headline = "No rival passed every gate. Inspect the lab for evidence.";
      break;
    case "share.created":
      s.share = p.url;
      break;
    case "machine.failed":
      touch(s, key, { phase: "failed", status: p.reason });
      break;
    case "machine.retired":
      touch(s, keyOf(s, e.instance_id) ?? p.name, { phase: "retired", status: "shut down", usd: p.usd });
      break;
    case "usage":
      s.usage = { total_usd: p.total_usd };
      break;
    case "run.finished":
      s.status = "finished";
      if (!s.winner) s.headline = "Finished without a winner.";
      break;
    case "run.failed":
      s.status = "failed"; s.error = p.reason; s.headline = `Run failed: ${p.reason}`;
      break;
    case "run.cancelled":
      s.status = "cancelled"; s.headline = "Cancelled. Every machine was released.";
      break;
  }
  return s;
}

export const short = (d?: string) => (d ? d.slice(0, 8) : "");
