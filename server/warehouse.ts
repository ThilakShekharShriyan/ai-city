// The warehouse: one Archil disk per run, shared by the city's buildings.
//
//   orchestrator ──putObject──▶ warehouse disk ◀── read-only mount ── test lab, arcade
//                               │ checkpoint "foundation" (via disk.exec, a throwaway VM)
//                               └─ branch "rewind-<style>" ──archil mount --branch──▶ arcade (recovery)
//
// Builders (workshop + rivals) never mount it and never hold a warehouse credential: they must stay
// mount-free so they can be forked while running, and a branch is not a security boundary.
// Readers keep one long-lived read-only mount and run `archil invalidate-cache` at each handoff
// (directory listings are otherwise cached for minutes; measured: new files visible in ~0.1 s after it).
import * as archil from "disk";
import type { Disk } from "disk";
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

export const WH_MOUNT = "/mnt/warehouse";
const LOCAL = resolve("data/warehouse");
const TTL_HOURS = Number(process.env.AI_CITY_WAREHOUSE_TTL_H ?? 24);

export interface MountSpec { path: string; readOnly: boolean; disk?: string; hostDir?: string }
export interface WarehouseEntry { key: string; size: number }

export interface Warehouse {
  kind: "archil" | "local";
  id: string;          // disk id (archil) or a local label
  name: string;
  label: string;
  /** Mount for a reader building, passed to backend.create(). */
  readerMount(): MountSpec;
  /** Command prefix a reader runs before each handoff so it sees files published since it mounted. */
  refreshCmd: string;
  publish(prefix: string, files: Record<string, string>, digest: string): Promise<number>;
  checkpoint(name: string): Promise<{ ms: number; serverMs: number | null }>;
  branch(name: string, fromCheckpoint: string): Promise<number>;
  /** Shell command + env for a reader to mount a branch at `at`. */
  mountBranch(branch: string, at: string): Promise<{ cmd: string; env: Record<string, string> }>;
  list(prefix?: string): Promise<WarehouseEntry[]>;
  read(key: string): Promise<Uint8Array | null>;
  branches(): Promise<string[]>;
  /** End of run: revoke the mount token. The disk is kept for browsing until TTL cleanup. */
  close(): Promise<void>;
}

export const warehouseName = (runId: string) => `aicity-wh-${runId.toLowerCase().replace(/[^a-z0-9-]/g, "-")}`.slice(0, 63);

// ---------------------------------------------------------------- Archil
class ArchilWarehouse implements Warehouse {
  kind = "archil" as const;
  refreshCmd = `archil invalidate-cache ${WH_MOUNT} >/dev/null 2>&1 || true`;
  private token: { token: string; identifier: string } | null = null;
  constructor(private disk: Disk) {}
  get id() { return this.disk.id; }
  get name() { return this.disk.name; }
  get label() { return `archil disk ${this.disk.name}`; }
  readerMount(): MountSpec { return { path: WH_MOUNT, readOnly: true, disk: this.disk.id }; }

  async publish(prefix: string, files: Record<string, string>, digest: string) {
    const t0 = Date.now();
    await Promise.all(Object.entries(files).map(([f, body]) => this.disk.putObject(`${prefix}/${f}`, body)));
    await this.disk.putObject(`${prefix}/DIGEST`, `${digest}\n`);
    return Date.now() - t0;
  }
  async checkpoint(name: string) {
    const t0 = Date.now();
    const r: any = await this.disk.exec(`archil checkpoints create /mnt/archil ${name}`);
    if ((r.exitCode ?? 0) !== 0) throw new Error(`checkpoint failed: ${r.stderr || r.stdout}`);
    return { ms: Date.now() - t0, serverMs: r.timing?.executeMs ?? null };
  }
  async branch(name: string, fromCheckpoint: string) {
    for (let i = 0; ; i++) { // a checkpoint must be committed before it can be branched
      const t0 = Date.now();
      try { await this.disk.createBranch({ name, fromCheckpoint }); return Date.now() - t0; }
      catch (e) { if (i >= 20) throw e; await new Promise((r) => setTimeout(r, 250)); }
    }
  }
  async mountBranch(branch: string, at: string) {
    this.token ??= await this.disk.createToken(`${this.disk.name}-reader`.slice(0, 60));
    return {
      cmd: `mkdir -p ${at} && archil mount "$WH_DISK" ${at} --region "$WH_REGION" --branch ${branch} --read-only`,
      env: { ARCHIL_MOUNT_TOKEN: this.token.token, WH_DISK: this.disk.id, WH_REGION: process.env.ARCHIL_REGION ?? "aws-us-east-1" },
    };
  }
  async list(prefix = "") {
    const out: WarehouseEntry[] = [];
    let token: string | undefined;
    do {
      const r = await this.disk.listObjects(prefix, { recursive: true, ...(token ? { continuationToken: token } : {}) } as any);
      out.push(...r.objects.map((o) => ({ key: o.key, size: o.size })));
      token = r.isTruncated ? r.nextContinuationToken : undefined;
    } while (token && out.length < 2000);
    return out;
  }
  async read(key: string) { try { return await this.disk.getObject(key); } catch { return null; } }
  async branches() { try { return (await this.disk.listBranches()).map((b: any) => b.name); } catch { return []; } }
  async close() {
    if (this.token) await this.disk.removeTokenUser(this.token.identifier).catch(() => {});
    this.token = null;
  }
}

// ---------------------------------------------------------------- Local (dev only)
class LocalWarehouse implements Warehouse {
  kind = "local" as const;
  refreshCmd = "true";
  constructor(public name: string, private dir: string) {}
  get id() { return `local-${this.name}`; }
  get label() { return `local folder data/warehouse/${this.name}`; }
  private get root() { return resolve(this.dir, "root"); }
  readerMount(): MountSpec { return { path: WH_MOUNT, readOnly: true, hostDir: this.root }; }
  async publish(prefix: string, files: Record<string, string>, digest: string) {
    const t0 = Date.now();
    for (const [f, body] of Object.entries({ ...files, DIGEST: `${digest}\n` })) {
      const p = resolve(this.root, prefix, f);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, body);
    }
    return Date.now() - t0;
  }
  async checkpoint(name: string) {
    const t0 = Date.now();
    await cp(this.root, resolve(this.dir, "checkpoints", name), { recursive: true });
    return { ms: Date.now() - t0, serverMs: null };
  }
  async branch(name: string, from: string) {
    const t0 = Date.now();
    await cp(resolve(this.dir, "checkpoints", from), resolve(this.dir, "branches", name), { recursive: true });
    return Date.now() - t0;
  }
  async mountBranch(branch: string, at: string) {
    return { cmd: `mkdir -p "$(dirname ${at})" && ln -sfn '${resolve(this.dir, "branches", branch)}' ${at}`, env: {} };
  }
  async list(prefix = "") {
    const out: WarehouseEntry[] = [];
    const walk = async (d: string, rel: string) => {
      for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) await walk(resolve(d, e.name), r);
        else if (r.startsWith(prefix)) out.push({ key: r, size: (await stat(resolve(d, e.name))).size });
      }
    };
    await walk(this.root, "");
    return out;
  }
  async read(key: string) { try { return new Uint8Array(await readFile(resolve(this.root, key))); } catch { return null; } }
  async branches() { return readdir(resolve(this.dir, "branches")).catch(() => []); }
  async close() {}
}

// ---------------------------------------------------------------- factory, lookup, cleanup
const useArchil = () => !!process.env.ARCHIL_API_KEY && process.env.AI_CITY_BACKEND !== "local";

export async function openWarehouse(runId: string): Promise<Warehouse> {
  const name = warehouseName(runId);
  if (!useArchil()) {
    const dir = resolve(LOCAL, name);
    await mkdir(resolve(dir, "root"), { recursive: true });
    return new LocalWarehouse(name, dir);
  }
  const existing = (await archil.listDisks()).find((d) => d.name === name);
  return new ArchilWarehouse(existing ?? (await archil.createDisk({ name } as any)).disk);
}

/** Read-only access to a past run's warehouse (for the inspector's file browser). */
export async function findWarehouse(runId: string): Promise<Warehouse | null> {
  const name = warehouseName(runId);
  if (!useArchil()) {
    const dir = resolve(LOCAL, name);
    return (await stat(dir).catch(() => null)) ? new LocalWarehouse(name, dir) : null;
  }
  const d = (await archil.listDisks()).find((x) => x.name === name);
  return d ? new ArchilWarehouse(d) : null;
}

/** Delete warehouses of runs that are no longer active and older than the TTL. */
export async function cleanupWarehouses(active: Set<string>, createdAt: (runId: string) => number | null) {
  const cutoff = Date.now() - TTL_HOURS * 3600_000;
  const stale = (runName: string) => {
    const run = [...active].find((id) => warehouseName(id) === runName);
    if (run) return false;
    return true;
  };
  if (!useArchil()) {
    for (const n of await readdir(LOCAL).catch(() => [])) {
      const st = await stat(resolve(LOCAL, n)).catch(() => null);
      if (st && stale(n) && st.mtimeMs < cutoff) await rm(resolve(LOCAL, n), { recursive: true, force: true });
    }
    return;
  }
  for (const d of await archil.listDisks()) {
    if (!d.name?.startsWith("aicity-wh-") || !stale(d.name)) continue;
    const created = Date.parse((d as any).createdAt ?? (d as any).created_at ?? "") || createdAt(d.name) || 0;
    if (created && created < cutoff) await d.delete().catch(() => {});
  }
}
