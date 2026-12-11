// The vault: an Archil disk that outlives every VM. Holds artifacts by digest, frames, test
// reports and the append-only event log of each run, so a replay works with every machine off.
// Without Archil keys it falls back to data/vault on this computer.
import * as archil from "disk";
import type { Disk } from "disk";
import { mkdir, readFile, writeFile, appendFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const DISK_NAME = process.env.AI_CITY_DISK ?? "ai-city-vault";
const LOCAL = resolve("data/vault");

export interface Vault {
  kind: "archil" | "local";
  label: string;
  put(key: string, body: Uint8Array | string, contentType?: string): Promise<void>;
  append(key: string, line: string): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  share(key: string, seconds?: number): Promise<string | null>;
}

class ArchilVault implements Vault {
  kind = "archil" as const;
  constructor(private disk: Disk) {}
  get label() { return `archil disk ${this.disk.name ?? DISK_NAME}`; }
  async put(key: string, body: Uint8Array | string, contentType?: string) {
    await this.disk.putObject(key, body, contentType ? { contentType } : undefined);
  }
  async append(key: string, line: string) {
    await this.disk.appendObject(key, line, { contentType: "application/x-ndjson" });
  }
  async get(key: string) {
    try { return await this.disk.getObject(key); } catch { return null; }
  }
  async share(key: string, seconds = 604800) {
    try { return (await this.disk.share(key, { expiresIn: seconds })).url; } catch { return null; }
  }
}

class LocalVault implements Vault {
  kind = "local" as const;
  label = "local folder data/vault";
  async put(key: string, body: Uint8Array | string) {
    const p = resolve(LOCAL, key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, body);
  }
  async append(key: string, line: string) {
    const p = resolve(LOCAL, key);
    await mkdir(dirname(p), { recursive: true });
    await appendFile(p, line);
  }
  async get(key: string) {
    try { return new Uint8Array(await readFile(resolve(LOCAL, key))); } catch { return null; }
  }
  async share() { return null; }
}

let vault: Promise<Vault> | null = null;

export function getVault(): Promise<Vault> {
  vault ??= (async () => {
    if (!process.env.ARCHIL_API_KEY || process.env.AI_CITY_BACKEND === "local") return new LocalVault();
    const existing = (await archil.listDisks()).find((d) => d.name === DISK_NAME);
    const disk = existing ?? (await archil.createDisk({ name: DISK_NAME } as any)).disk;
    return new ArchilVault(disk);
  })();
  vault.catch(() => { vault = null; }); // a transient Archil error must not break the server until restart
  return vault;
}
