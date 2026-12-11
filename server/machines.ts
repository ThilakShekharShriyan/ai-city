// One interface, two backends.
//  - ArchilBackend: every machine is an Archil persistent sandbox (a Firecracker microVM).
//  - LocalBackend:  a temp directory on this computer. Only for developing without keys;
//                   the city labels these runs as "local" so they are never confused with real VMs.
import * as archil from "disk";
import type { Sandbox } from "disk";
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile, rm, cp } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { symlink } from "node:fs/promises";
import type { MountSpec } from "./warehouse.ts";

export type Role = "workshop" | "rival" | "lab" | "arcade";

export interface ExecOpts { cwd?: string; timeoutSeconds?: number; env?: Record<string, string> }
export interface ExecResult { exitCode: number; stdout: string; stderr: string; ms: number }

export interface Machine {
  id: string;
  name: string;
  role: Role;
  /** Absolute path of the working root inside the machine. */
  root: string;
  exec(command: string, opts?: ExecOpts): Promise<ExecResult>;
  upload(path: string, body: Uint8Array | string): Promise<void>;
  download(path: string): Promise<Uint8Array | null>;
  fork(name: string, role: Role): Promise<{ machine: Machine; ms: number }>;
  /** Snapshot CPU + memory once so several forks can branch from the same saved moment. */
  pause(): Promise<number>;
  resume(): Promise<number>;
  /** Deny all outbound traffic except Archil storage (mounts keep working). Returns ms, or null if unsupported. */
  /** Deny all outbound traffic; with storage=true, still allow Archil's disk endpoints (for mounts). */
  lockNetwork(storage: boolean): Promise<number | null>;
  retire(): Promise<void>;
  usageUsd(): Promise<number | null>;
}

export interface CreateSpec {
  name: string;
  role: Role;
  runId: string;
  image: string;
  vcpu: number;
  memMiB: number;
  mounts?: MountSpec[];
}

export interface Backend {
  kind: "archil" | "local";
  create(spec: CreateSpec): Promise<{ machine: Machine; ms: number }>;
  /** Delete leftover machines from runs that are no longer active. */
  cleanup(activeRunIds: Set<string>): Promise<number>;
}

export const IMAGES = {
  node: "node:24-bookworm-slim",
  arcade: "mcr.microsoft.com/playwright:v1.65.2-noble",
};

// ---------------------------------------------------------------- Archil

const CONTROL_PLANES: Record<string, string> = {
  "aws-us-east-1": "https://control.green.us-east-1.aws.prod.archil.com",
  "aws-us-west-2": "https://control.green.us-west-2.aws.prod.archil.com",
  "aws-eu-west-1": "https://control.green.eu-west-1.aws.prod.archil.com",
};
export function controlPlane() {
  return process.env.ARCHIL_BASE_URL ?? CONTROL_PLANES[process.env.ARCHIL_REGION ?? "aws-us-east-1"];
}
/** The usage response's exact field names aren't documented; find the first plausible total-cost number. */
function findCost(o: any): number | null {
  if (!o || typeof o !== "object") return null;
  for (const k of ["totalCost", "total_cost", "cost", "costUsd", "cost_usd", "total"]) {
    if (typeof o[k] === "number") return o[k];
    if (o[k] && typeof o[k] === "object") { const v = findCost(o[k]); if (v !== null) return v; }
  }
  return null;
}

class ArchilMachine implements Machine {
  root = "/work";
  constructor(public sb: Sandbox, public role: Role) {}
  get id() { return this.sb.id; }
  get name() { return this.sb.name; }

  async exec(command: string, opts: ExecOpts = {}): Promise<ExecResult> {
    const t0 = Date.now();
    const r = await this.sb.exec(command, { cwd: opts.cwd ?? this.root, timeoutSeconds: opts.timeoutSeconds ?? 120, ...(opts.env ? { env: opts.env } : {}) } as any);
    return { exitCode: r.exitCode ?? (r.status === "completed" ? 0 : 1), stdout: r.stdout, stderr: r.stderr, ms: Date.now() - t0 };
  }

  async upload(path: string, body: Uint8Array | string) {
    await this.sb.exec(`mkdir -p '${dirname(path)}'`);
    await this.sb.files.uploadFile(typeof body === "string" ? new TextEncoder().encode(body) : body, path);
  }

  async download(path: string): Promise<Uint8Array | null> {
    const chunks: Uint8Array[] = [];
    try {
      await this.sb.files.downloadFile(path, (c) => { chunks.push(c); });
    } catch {
      return null;
    }
    return Buffer.concat(chunks);
  }

  async fork(name: string, role: Role) {
    const t0 = Date.now();
    const child = await this.sb.fork({ name, labels: { ...this.sb.labels, role } });
    return { machine: new ArchilMachine(child, role), ms: Date.now() - t0 };
  }

  async pause() { const t0 = Date.now(); await this.sb.pause(); return Date.now() - t0; }
  async lockNetwork(storage: boolean) {
    const t0 = Date.now();
    await this.sb.updateNetwork({ egress: { default: "deny", allow: storage ? ["mount.*.archil.com", "data.*.archil.com"] : [] } } as any);
    return Date.now() - t0;
  }
  async resume() { const t0 = Date.now(); await this.sb.resume(); return Date.now() - t0; }

  async retire() {
    try { await this.sb.stop(); } catch { /* already stopped */ }
    try { await this.sb.delete(); } catch { /* has forks or already gone; cleanup() catches leftovers */ }
  }

  async usageUsd(): Promise<number | null> {
    // Get Sandbox Usage: GET /api/sandboxes/{sid}/usage. Not on the SDK object yet, so call the API directly.
    try {
      const res = await fetch(`${controlPlane()}/api/sandboxes/${this.sb.id}/usage`, {
        headers: { authorization: `Bearer ${process.env.ARCHIL_API_KEY}` },
      });
      if (!res.ok) return null;
      const j: any = await res.json();
      return findCost(j?.data ?? j);
    } catch {
      return null;
    }
  }
}

export class ArchilBackend implements Backend {
  kind = "archil" as const;
  async create(spec: CreateSpec) {
    const t0 = Date.now();
    const sb = await archil.createSandbox({
      name: spec.name,
      baseImage: spec.image,
      vcpuCount: spec.vcpu,
      memSizeMiB: spec.memMiB,
      labels: { app: "ai-city", run: spec.runId, role: spec.role },
      maxTtlSeconds: 3600,
      onTimeout: "delete",
      ...(spec.mounts?.length ? { mounts: spec.mounts.map((m) => ({ disk: m.disk!, path: m.path, readOnly: m.readOnly })) } : {}),
    } as any);
    const ms = Date.now() - t0;
    await sb.exec("mkdir -p /work", { cwd: "/" });
    return { machine: new ArchilMachine(sb, spec.role), ms };
  }

  async cleanup(active: Set<string>) {
    const all = await archil.listSandboxes({ labels: { app: "ai-city" } });
    const stale = all.filter((s) => !active.has(s.labels.run ?? ""));
    // Newest first, so forks go before the sandboxes they were forked from.
    stale.sort((a, b) => +b.createdAt - +a.createdAt);
    let n = 0;
    for (const s of stale) {
      try { await s.stop(); } catch {}
      try { await s.delete(); n++; } catch {}
    }
    return n;
  }
}

// ---------------------------------------------------------------- Local (dev only)

const LOCAL_ROOT = resolve("data/local-machines");

class LocalMachine implements Machine {
  id = `local-${randomUUID().slice(0, 8)}`;
  root: string;
  constructor(public name: string, public role: Role) {
    this.root = resolve(LOCAL_ROOT, this.id);
  }
  // /work and /mnt live inside the machine's folder; mounts are symlinks to the warehouse folder.
  private map(p: string) { return p.startsWith("/work") ? this.root + p.slice(5) : p.startsWith("/mnt/") ? `${this.root}${p}` : p; }

  exec(command: string, opts: ExecOpts = {}): Promise<ExecResult> {
    const t0 = Date.now();
    const cmd = command.replaceAll("/work", this.root).replaceAll("/mnt/", `${this.root}/mnt/`);
    return new Promise((done) => {
      const child = spawn("bash", ["-lc", cmd], { cwd: this.map(opts.cwd ?? "/work"), env: { ...LOCAL_ENV(), ...opts.env } });
      let stdout = "", stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      const timer = setTimeout(() => child.kill("SIGKILL"), (opts.timeoutSeconds ?? 120) * 1000);
      child.on("close", (code) => {
        clearTimeout(timer);
        done({ exitCode: code ?? 1, stdout, stderr, ms: Date.now() - t0 });
      });
    });
  }

  async upload(path: string, body: Uint8Array | string) {
    const p = this.map(path);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, body);
  }

  async download(path: string) {
    try { return new Uint8Array(await readFile(this.map(path))); } catch { return null; }
  }

  async fork(name: string, role: Role) {
    const t0 = Date.now();
    const child = new LocalMachine(name, role);
    await cp(this.root, child.root, { recursive: true });
    return { machine: child as Machine, ms: Date.now() - t0 };
  }

  async pause() { return 0; }
  async resume() { return 0; }
  async lockNetwork(_storage: boolean) { return null; }
  async retire() { await rm(this.root, { recursive: true, force: true }); }
  async usageUsd() { return 0; }
}

export class LocalBackend implements Backend {
  kind = "local" as const;
  async create(spec: CreateSpec) {
    const t0 = Date.now();
    const m = new LocalMachine(spec.name, spec.role);
    await mkdir(m.root, { recursive: true });
    for (const mt of spec.mounts ?? []) {
      if (!mt.hostDir) continue;
      await mkdir(dirname(`${m.root}${mt.path}`), { recursive: true });
      await symlink(mt.hostDir, `${m.root}${mt.path}`);
    }
    return { machine: m as Machine, ms: Date.now() - t0 };
  }
  async cleanup() { await rm(LOCAL_ROOT, { recursive: true, force: true }); return 0; }
}

export function pickBackend(): Backend {
  if (process.env.AI_CITY_BACKEND === "local") return new LocalBackend();
  if (process.env.ARCHIL_API_KEY) return new ArchilBackend();
  return new LocalBackend();
}

/** Local-mode child processes get a minimal environment: never the host's API keys. */
function LOCAL_ENV(): Record<string, string> {
  const keep = ["PATH", "HOME", "LANG", "TERM", "TMPDIR", "PLAYWRIGHT_BROWSERS_PATH"];
  return Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]!]));
}
