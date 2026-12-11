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
  role: "workshop" | "rival" | "lab" | "arcade" | "warehouse";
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
  mounts?: string[];
  replacedBy?: string;   // a rewind replaced this VM with a fresh fork of the workshop
  slotKey?: string;      // this VM stands where that (replaced) rival stood
  network?: string;
  rewound?: boolean;
  chaos?: boolean;
}

export interface WarehouseView {
  id: string; disk: string; label: string; kind: string; mount: string; createMs: number;
  published: { at: number; path: string; digest: string; by: string; rival?: string; bytes: number; ms: number; files: { name: string; bytes: number }[] }[];
  checkpoints: { at: number; name: string; digest: string; ms: number; serverMs: number | null }[];
  branches: { at: number; name: string; from: string; ms: number; purpose: string }[];
  verified: { at: number; by: string; path: string; digest: string; got: string; match: boolean; ms: number }[];
  rewinds: { at: number; rival: string; style: string; from?: string | null; to?: string; branch: string; forkMs?: number; vmDigest?: string; branchMs?: number; mountMs?: number; playableMs?: number; playable: boolean; reason: string; error?: string }[];
  chaos: { at: number; rival: string; style: string; what: string }[];
  retainedHours?: number;
}

export interface TestView { at: number; digest: string; rival: string; suite: string; name: string; status: string; message?: string; ms?: number }
export interface Parcel { seq: number; at: number; from: string; to: string; digest: string; rival?: string }
export interface Frame { digest: string; rival: string; frame: string; url: string; at: number }
export interface Score { rival: string; style: string; digest: string; gates: boolean; pass_rate: number; contract: any; hidden: any; browser: any; critic: any; rewound?: boolean }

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
  warehouse?: WarehouseView;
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
                             vcpu: p.vcpu, memMiB: p.memMiB, bornAt: e.elapsed_ms, actions: [], files: {}, mounts: p.mounts };
      break;
    case "machine.network":
      touch(s, key, { network: p.error ? `open (lock failed: ${p.error})` : `${p.policy} · locked in ${p.ms} ms` });
      break;
    case "warehouse.created":
      s.idToKey[p.id] = "warehouse";
      s.warehouse = { id: p.id, disk: p.disk, label: p.label, kind: p.kind, mount: p.mount, createMs: p.ms,
                      published: [], checkpoints: [], branches: [], verified: [], rewinds: [], chaos: [] };
      s.machines.warehouse = { key: "warehouse", id: p.id, role: "warehouse", phase: "ready", status: `disk ${p.disk}`,
                               bornAt: e.elapsed_ms, actions: [], files: {} };
      break;
    case "warehouse.published":
      if (s.warehouse) s.warehouse = { ...s.warehouse, published: [...s.warehouse.published, { at: e.elapsed_ms, path: p.path, digest: p.digest, by: p.by, rival: p.rival, bytes: p.bytes, ms: p.ms, files: p.files ?? [] }] };
      touch(s, "warehouse", { phase: "working", status: `stored ${p.path.split("/")[0]} ${String(p.digest).slice(0, 8)}` });
      break;
    case "warehouse.checkpoint":
      if (s.warehouse) s.warehouse = { ...s.warehouse, checkpoints: [...s.warehouse.checkpoints, { at: e.elapsed_ms, name: p.name, digest: p.digest, ms: p.ms, serverMs: p.server_ms }] };
      touch(s, "warehouse", { phase: "working", status: `checkpoint "${p.name}" · ${p.server_ms ?? p.ms} ms` });
      s.headline = `Checkpointed the foundation on the Archil disk in ${p.server_ms ?? p.ms} ms`;
      break;
    case "warehouse.branch":
      if (s.warehouse) s.warehouse = { ...s.warehouse, branches: [...s.warehouse.branches, { at: e.elapsed_ms, name: p.name, from: p.from, ms: p.ms, purpose: p.purpose }] };
      touch(s, "warehouse", { phase: "working", status: `branch "${p.name}" · ${p.ms} ms` });
      break;
    case "warehouse.verified":
      if (s.warehouse) s.warehouse = { ...s.warehouse, verified: [...s.warehouse.verified, { at: e.elapsed_ms, by: p.by, path: p.path, digest: p.digest, got: p.got, match: p.match, ms: p.ms }] };
      touch(s, key, { status: `read ${String(p.digest).slice(0, 8)} from the warehouse · digest ${p.match ? "matches" : "MISMATCH"}` });
      break;
    case "chaos.injected":
      if (s.warehouse) s.warehouse = { ...s.warehouse, chaos: [...s.warehouse.chaos, { at: e.elapsed_ms, rival: p.rival, style: p.style, what: p.what }] };
      touch(s, key, { chaos: true, status: "chaos monkey broke the renderer" });
      break;
    case "rival.rewound":
      if (s.warehouse) s.warehouse = { ...s.warehouse, rewinds: [...s.warehouse.rewinds, { at: e.elapsed_ms, rival: p.rival, style: p.style, from: p.from_digest, to: p.to_digest,
        branch: p.branch, forkMs: p.fork_ms, vmDigest: p.vm_digest, branchMs: p.branch_ms, mountMs: p.mount_ms, playableMs: p.playable_ms, playable: p.playable, reason: p.reason, error: p.error }] };
      touch(s, key ?? p.rival, { rewound: !!p.playable, phase: p.playable ? "done" : "failed",
        status: p.playable ? `⏪ fresh fork of the foundation · playable in ${(p.playable_ms / 1000).toFixed(1)} s` : `rewind failed: ${p.error ?? p.reason}` });
      s.headline = p.playable ? `${p.style} broke: Archil forked the foundation moment again, and it plays` : `${p.style} could not be rewound`;
      break;
    case "warehouse.closed":
      if (s.warehouse) s.warehouse = { ...s.warehouse, retainedHours: p.retained_hours };
      touch(s, "warehouse", { phase: "done", status: `kept ${p.retained_hours} h for browsing` });
      break;
    case "machine.ready":
      s.idToKey[p.id] = p.name;
      touch(s, p.name, { id: p.id, phase: "ready", status: "ready", kernel: p.kernel, createMs: p.create_ms });
      break;
    case "machine.status": {
      const working = !/^(ready|done)/.test(p.text);
      touch(s, key, { status: p.text, phase: (working ? "working" : p.text === "done" ? "done" : "ready") as Phase });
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
                             image: parent?.image, kernel: parent?.kernel, network: parent?.network ? `${parent.network.split(" · ")[0]} · inherited from the workshop` : undefined,
                             ...(p.replaces ? { slotKey: p.replaces, status: "forked from the foundation moment" } : {}) };
      if (p.replaces && s.machines[p.replaces]) s.machines[p.replaces] = { ...s.machines[p.replaces], replacedBy: p.name };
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
      if (keyOf(s, p.to) === "warehouse") s.headline = "Publishing a build to the warehouse disk…";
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
