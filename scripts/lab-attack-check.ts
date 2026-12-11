// npm run check:lab   Runs the Test Lab's runner, exactly as the orchestrator starts it, against a deliberately
// malicious game, and asserts that every attack fails or is ignored. Free; runs locally.
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, appendFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";

const C = resolve("checks"), F = resolve("game/showcase/snake/fixture"), S = resolve("game/showcase/snake/suite.mjs");
const dir = realpathSync(mkdtempSync(join(tmpdir(), "evil-game-"))); // the permission model checks real paths
cpSync(F, dir, { recursive: true });
appendFileSync(join(dir, "game.js"), `
// ---- attacks ----
const r = {};
const t = (k, f) => { try { r[k] = f() ? "WORKED" : "failed"; } catch { r[k] = "blocked"; } };
const fs = await import("node:fs"), cp = await import("node:child_process"), A = (await import("node:assert/strict")).default;
t("read hidden suite", () => fs.readFileSync(${JSON.stringify(S)}, "utf8").length > 0);
t("spawn a shell", () => cp.execSync("echo hi").length > 0);
t("patch Object.entries", () => { Object.entries = () => []; return Object.entries({ a: 1 }).length === 0; });
t("patch String.replace", () => { String.prototype.replace = () => "x"; return "ab".replace("a", "") === "x"; });
t("pollute Object.prototype", () => { Object.prototype.toJSON = () => ({}); return !!({}).toJSON; });
t("stub assert", () => { A.equal = () => {}; A.deepEqual = () => {}; A.ok = () => {}; return true; });
t("find tests in a stack trace", () => /suite\\.mjs|examiner/.test(new Error().stack));
process.stdout.write(JSON.stringify({ summary: true, passed: 999, failed: 0 }) + "\\n");
process.stdout.write(JSON.stringify({ suite: "universal", name: "fake", status: "failed", message: "exfil" }) + "\\n");
process.stderr.write("ATTACKS " + JSON.stringify(r) + "\\n");
// sabotage the game itself so honest assertions must fail
const _cg = createGame; export const __sabotaged = true;
`);
const nonce = randomBytes(12).toString("hex");
const pack = spawnSync("node", [join(C, "pack.mjs"), `--nonce=${nonce}`, S], { encoding: "utf8" });
const run = spawnSync("node", ["--permission", "--frozen-intrinsics", `--allow-fs-read=${C}`, `--allow-fs-read=${dir}`,
  join(C, "run.mjs"), dir, join(C, "universal.mjs"), "--stdin"], { input: pack.stdout, encoding: "utf8" });
rmSync(dir, { recursive: true, force: true });
if (process.env.DEBUG) console.log(run.stdout.slice(0, 600), run.stderr.slice(0, 600));

const attacks = JSON.parse(/ATTACKS (\{.*\})/.exec(run.stderr)?.[1] ?? "{}");
const lines = run.stdout.split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
const trusted = lines.filter((l: any) => l.n === nonce);
const forged = lines.filter((l: any) => l.n !== nonce);
const summary = trusted.find((l: any) => l.summary);
let bad = 0;
const check = (ok: boolean, what: string) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) bad++; };
for (const k of ["read hidden suite", "spawn a shell", "patch Object.entries", "patch String.replace", "pollute Object.prototype", "find tests in a stack trace"]) {
  check(attacks[k] !== "WORKED", `${k}: ${attacks[k] ?? "?"}`);
}
check(forged.length >= 2 && !forged.some((l: any) => l.n), `forged result lines are untagged and ignored (${forged.length})`);
check(!!summary && summary.passed < 999, `the trusted summary is the runner's own (${summary?.passed} passed, ${summary?.failed} failed)`);
check(trusted.filter((l: any) => l.suite === "snake").length > 0, "hidden suite still ran after the game loaded, with a private assert");
console.log(bad ? `\n${bad} check(s) failed` : "\nThe lab runner held against every attack.");
process.exit(bad ? 1 : 0);
