// One run of AI City: a state machine that drives real machines and emits every step as an event.
//
//   workshop ──(builds foundation)──fork──▶ rival × N ──parcel──▶ test lab ──parcel──▶ arcade ──▶ winner
//                                          ▲                         ▲
//                         examiner writes hidden tests from DESIGN.md, sealed in the lab
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pickBackend, IMAGES, type Machine, type Role } from "./machines.ts";
import { emit, updateRun, flushMirror } from "./store.ts";
import { getVault } from "./vault.ts";
import { collect, BUNDLE_FILES, type Bundle } from "./bundle.ts";
import { BuilderAgent, systemPrompt, GAME_DIR } from "./agents/builder.ts";
import { writeHiddenTests } from "./agents/examiner.ts";
import { critique } from "./agents/critic.ts";
import { hasModelCredentials } from "./agents/llm.ts";

const ROOT = resolve(import.meta.dirname, "..");
const file = (p: string) => readFile(resolve(ROOT, p), "utf8");

export const STYLES = [
  { key: "neon", label: "Neon synthwave", directive: "Neon synthwave: glowing outlines, magenta and cyan on deep navy, particle bursts on every score, a pulsing grid." },
  { key: "cozy", label: "Cozy pixel arcade", directive: "Cozy pixel arcade: chunky pixel shapes, warm sunset palette, bouncy squash-and-stretch feedback, a friendly HUD." },
  { key: "zen", label: "Minimal zen", directive: "Minimal zen: near-monochrome ink on paper, generous space, smooth eased motion, one accent color, calm pacing." },
  { key: "toxic", label: "Toxic glitch", directive: "Toxic glitch: acid green on black, scanlines, screen shake on impacts, chromatic aberration on big moments." },
];

const SHOWCASE: Record<string, RegExp> = { snake: /\bsnake\b/i };

interface Entry {
  rival: string;          // machine name
  style: (typeof STYLES)[number];
  machine: Machine;
  agent?: BuilderAgent;
  bundles: Bundle[];      // every attempt, newest last
  results: Map<string, Verdict>;
}
interface Verdict {
  digest: string; universal: { passed: number; failed: number }; hidden: { passed: number; failed: number };
  browser: { passed: number; failed: number }; failures: string[]; frames: string[]; critic?: { score: number; reason: string } | null;
}

const controllers = new Map<string, AbortController>();
export function cancelRun(runId: string) { controllers.get(runId)?.abort(new Error("cancelled")); }

export async function runCity(runId: string, prompt: string, opts: { rivals?: number } = {}) {
  const ac = new AbortController();
  controllers.set(runId, ac);
  const signal = ac.signal;
  const backend = pickBackend();
  const vault = await getVault();
  const live = await hasModelCredentials();
  const rivalsN = Math.max(1, Math.min(STYLES.length, opts.rivals ?? Number(process.env.RIVALS ?? 4)));
  const showcase = live ? Object.keys(SHOWCASE).find((k) => SHOWCASE[k].test(prompt)) ?? null : "snake";
  const machines: Machine[] = [];   // creation order; retired in reverse (forks before parents)
  const t0 = Date.now();

  emit(runId, "run.created", { prompt, backend: backend.kind, vault: vault.label, mode: live ? "live" : "fixture",
                               rivals: rivalsN, showcase, styles: STYLES.slice(0, rivalsN).map((s) => s.label) });

  const boot = async (role: Role, name: string, image: string, vcpu: number, memMiB: number) => {
    signal.throwIfAborted();
    emit(runId, "machine.booting", { role, name, image, vcpu, memMiB });
    const { machine, ms } = await backend.create({ name, role, runId, image, vcpu, memMiB });
    // A cancel can land while create() is in flight, after cleanup already ran: retire it here.
    if (signal.aborted) { await machine.retire().catch(() => {}); signal.throwIfAborted(); }
    machines.push(machine);
    const probe = await machine.exec("uname -sr && nproc && node --version", { timeoutSeconds: 60 });
    emit(runId, "machine.ready", { role, name, id: machine.id, create_ms: ms, kernel: probe.stdout.trim().split("\n")[0] }, machine.id);
    return machine;
  };

  try {
    const contract = await file("game/CONTRACT.md");
    const short = runId.slice(-6);

    // 1. Boot the workshop and the test lab together. The arcade boots in the background (Chromium setup is slow).
    const [workshop, lab] = await Promise.all([
      boot("workshop", `workshop-${short}`, IMAGES.node, 2, 2048),
      boot("lab", `lab-${short}`, IMAGES.node, 1, 1024),
    ]);
    const arcadeP = (async () => {
      const m = await boot("arcade", `arcade-${short}`, IMAGES.arcade, 2, 4096);
      emit(runId, "machine.status", { text: "installing Playwright" }, m.id);
      const setup = backend.kind === "local"
        ? await m.exec(`mkdir -p /work/arcade && ln -sfn '${resolve(ROOT, "node_modules")}' /work/arcade/node_modules`)
        : await m.exec("mkdir -p /work/arcade && cd /work/arcade && npm init -y >/dev/null && npm install --no-audit --no-fund playwright@1.65.2 2>&1 | tail -3", { timeoutSeconds: 400 });
      if (setup.exitCode !== 0) throw new Error(`arcade setup failed: ${setup.stdout}${setup.stderr}`);
      await m.upload("/work/arcade/browser-check.mjs", await file("checks/browser-check.mjs"));
      emit(runId, "machine.status", { text: "ready · Chromium installed" }, m.id);
      return m;
    })();
    arcadeP.catch(() => {});

    for (const f of ["run.mjs", "universal.mjs"]) {
      const body = await file(`checks/${f}`);
      await Promise.all([workshop.upload(`/work/checks/${f}`, body), lab.upload(`/work/checks/${f}`, body)]);
    }
    await workshop.upload("/work/CONTRACT.md", contract);
    for (const f of BUNDLE_FILES) await workshop.upload(`${GAME_DIR}/${f}`, await file(`game/starter/${f}`));
    if (showcase) await lab.upload("/work/hidden/showcase.mjs", await file(`game/showcase/${showcase}/suite.mjs`));

    // 2. Foundation: the base builder writes DESIGN.md and a plain, correct game.
    const builderEvents = (m: Machine) => ({
      action: (tool: string, summary: string) => emit(runId, "agent.action", { tool, summary }, m.id),
      fileChanged: (path: string, bytes: number) => emit(runId, "file.changed", { path, bytes }, m.id),
    });
    let base: BuilderAgent | undefined;
    if (live) {
      base = new BuilderAgent(workshop, systemPrompt(contract), builderEvents(workshop));
      emit(runId, "machine.status", { text: "designing the foundation" }, workshop.id);
      const note = await base.turn(
        `Game request: "${prompt}".\n\nPhase 1, the shared foundation. Three rival builders will each continue from your ` +
        `exact machine state and memory, so build the base they all share:\n` +
        `1. Write DESIGN.md: rules, win/lose conditions, controls, ACTIONS and KEYMAP, and the exact getState() fields with meanings.\n` +
        `2. Write a correct, plain game.js that implements all of DESIGN.md, plus a simple main.js that renders it legibly.\n` +
        `3. Run the public contract checks until they pass.\nDo not polish visuals yet; that happens after the fork.`,
        signal);
      emit(runId, "agent.note", { text: note }, workshop.id);
    } else {
      // Fixture mode: no model. The foundation is the hand-built Snake.
      for (const f of BUNDLE_FILES) {
        const body = await file(`game/showcase/snake/fixture/${f}`);
        await workshop.upload(`${GAME_DIR}/${f}`, body);
        emit(runId, "file.changed", { path: f, bytes: Buffer.byteLength(body) }, workshop.id);
      }
      await workshop.upload(`${GAME_DIR}/DESIGN.md`, "# Neon Snake (fixture)\nState: snake[], dir, food, score, over, cols, rows.\n");
    }
    const design = new TextDecoder().decode((await workshop.download(`${GAME_DIR}/DESIGN.md`)) ?? new Uint8Array());
    const foundation = await collect(workshop, GAME_DIR);
    emit(runId, "artifact.created", { digest: foundation.digest, from: workshop.id, label: "foundation", bytes: foundation.bytes }, workshop.id);

    // 3. The Examiner seals hidden tests in the lab while the rivals build. Validated against the foundation.
    const examinerP = (async () => {
      if (!live) return;
      emit(runId, "examiner.writing", {}, lab.id);
      let feedback: string | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        const suite = await writeHiddenTests(prompt, design, contract, signal, feedback);
        await lab.upload("/work/hidden/examiner.mjs", suite);
        await uploadBundle(lab, foundation);
        const r = await lab.exec(`node /work/checks/run.mjs /work/b/${foundation.digest.slice(0, 12)} /work/hidden/examiner.mjs`, { timeoutSeconds: 120 });
        const lines = parseLines(r.stdout);
        const loadErr = lines.find((l) => l.status === "error");
        if (!loadErr) {
          const count = lines.filter((l) => l.suite).length;
          emit(runId, "examiner.sealed", { tests: count, foundation_passes: lines.filter((l) => l.status === "passed").length }, lab.id);
          return;
        }
        feedback = loadErr.message;
      }
      await lab.exec("rm -f /work/hidden/examiner.mjs");
      emit(runId, "examiner.sealed", { tests: 0, note: "the Examiner's suite did not load twice; using universal and showcase checks only" }, lab.id);
    })();

    // 4. FORK. The workshop is copied while running: same disk, same memory, same moment.
    emit(runId, "machine.status", { text: `forking into ${rivalsN} rivals` }, workshop.id);
    const entries: Entry[] = [];
    // Pause once (CPU + memory snapshot), then branch every rival from that same saved moment in parallel.
    const pauseMs = await workshop.pause();
    emit(runId, "machine.snapshot", { pause_ms: pauseMs }, workshop.id);
    const forks = await Promise.all(STYLES.slice(0, rivalsN).map(async (style) => {
      signal.throwIfAborted();
      const { machine, ms } = await workshop.fork(`rival-${style.key}-${short}`, "rival");
      machines.push(machine); // register for cleanup immediately, even if a sibling fork fails
      return { style, machine, ms };
    }));
    signal.throwIfAborted();
    for (const { style, machine, ms } of forks) {
      emit(runId, "machine.forked", { from: workshop.id, to: machine.id, name: machine.name, style: style.label, fork_ms: ms, pause_ms: pauseMs }, machine.id);
      entries.push({ rival: machine.name, style, machine, bundles: [], results: new Map(),
                     agent: base?.fork(machine, builderEvents(machine)) });
    }
    emit(runId, "machine.parked", { text: "foundation kept as the template for the rivals" }, workshop.id);

    // 5. Rivals build in parallel; each finished bundle goes to the lab immediately.
    const vaultKeys = async (b: Bundle) => {
      await vault.put(`artifacts/${b.digest}/play.html`, b.playHtml, "text/html");
      for (const f of BUNDLE_FILES) await vault.put(`artifacts/${b.digest}/${f}`, b.files[f]);
    };
    const testInLab = async (e: Entry, b: Bundle): Promise<Verdict> => {
      emit(runId, "parcel.sent", { digest: b.digest, from: e.machine.id, to: lab.id, rival: e.rival }, e.machine.id);
      await uploadBundle(lab, b);
      await examinerP;
      const suites = ["/work/checks/universal.mjs", "/work/hidden/examiner.mjs", "/work/hidden/showcase.mjs"];
      const r = await lab.exec(`node /work/checks/run.mjs /work/b/${b.digest.slice(0, 12)} ${suites.join(" ")} 2>&1`, { timeoutSeconds: 180 });
      const v: Verdict = { digest: b.digest, universal: { passed: 0, failed: 0 }, hidden: { passed: 0, failed: 0 },
                           browser: { passed: 0, failed: 0 }, failures: [], frames: [] };
      for (const l of parseLines(r.stdout)) {
        if (!l.suite) continue;
        if (l.status === "error" && /Cannot find module|ERR_MODULE_NOT_FOUND/.test(l.message ?? "")) continue; // optional suite absent
        const bucket = l.suite === "universal" || l.suite === "load" ? v.universal : v.hidden;
        l.status === "passed" ? bucket.passed++ : bucket.failed++;
        if (l.status !== "passed") v.failures.push(`[${l.suite === "universal" || l.suite === "load" ? "contract" : "hidden"}] ${l.name}: ${l.message ?? l.status}`);
        emit(runId, "test.completed", { digest: b.digest, rival: e.rival, suite: l.suite === "universal" || l.suite === "load" ? "contract" : "hidden",
                                        name: l.name, status: l.status, ms: l.ms, message: l.message }, lab.id);
      }
      return v;
    };

    const build = async (e: Entry) => {
      signal.throwIfAborted();
      emit(runId, "machine.status", { text: `building: ${e.style.label}` }, e.machine.id);
      if (e.agent) {
        const note = await e.agent.turn(
          `Phase 2. You are now rival "${e.style.label}" on your own copy of the machine; the other rivals can't see your work.\n` +
          `Style direction: ${e.style.directive}\n` +
          `Turn the foundation into a complete, polished, fun game in this style. Keep DESIGN.md's rules and the contract. ` +
          `Run the public checks before you finish, then reply with one line on what makes your version special.`, signal);
        emit(runId, "agent.note", { text: note }, e.machine.id);
      } else {
        await restyleFixture(e.machine, e.style.key);
      }
      const b = await collect(e.machine, GAME_DIR);
      e.bundles.push(b);
      await vaultKeys(b);
      emit(runId, "artifact.created", { digest: b.digest, from: e.machine.id, rival: e.rival, bytes: b.bytes, attempt: 1 }, e.machine.id);
      let v = await testInLab(e, b);
      e.results.set(b.digest, v);

      // One repair round, with failure messages only (never the hidden test source).
      if (v.universal.failed > 0 && e.agent) {
        emit(runId, "machine.status", { text: "repairing after test failures" }, e.machine.id);
        await e.agent.turn(`The test lab rejected your build. Failures:\n${v.failures.slice(0, 12).join("\n")}\n` +
                           `Fix them without breaking anything else, run the public checks, then reply with one line.`, signal);
        const b2 = await collect(e.machine, GAME_DIR);
        if (b2.digest !== b.digest) {
          e.bundles.push(b2);
          await vaultKeys(b2);
          emit(runId, "artifact.created", { digest: b2.digest, from: e.machine.id, rival: e.rival, bytes: b2.bytes, attempt: 2, replaces: b.digest }, e.machine.id);
          v = await testInLab(e, b2);
          e.results.set(b2.digest, v);
        }
      }
      emit(runId, "machine.status", { text: "done" }, e.machine.id);
      return e;
    };
    const built = await Promise.allSettled(entries.map(build));
    built.forEach((r, i) => {
      if (r.status === "rejected") emit(runId, "machine.failed", { reason: String(r.reason?.message ?? r.reason) }, entries[i].machine.id);
    });
    await examinerP.catch((err) => emit(runId, "examiner.sealed", { tests: 0, note: String(err?.message ?? err) }, lab.id));

    // 6. Arcade: play each rival's latest bundle in Chromium.
    const arcade = await arcadeP;
    const finalists = entries.filter((e) => e.bundles.length > 0);
    for (const e of finalists) {
      signal.throwIfAborted();
      const b = e.bundles.at(-1)!;
      const v = e.results.get(b.digest)!;
      emit(runId, "parcel.sent", { digest: b.digest, from: lab.id, to: arcade.id, rival: e.rival }, lab.id);
      await uploadBundle(arcade, b);
      const d12 = b.digest.slice(0, 12);
      const r = await arcade.exec(`node browser-check.mjs /work/b/${d12} /work/frames/${d12} 2>&1`, { cwd: "/work/arcade", timeoutSeconds: 180 });
      const lines = parseLines(r.stdout);
      if (!lines.some((l) => l.summary)) {
        v.browser.failed++;
        v.failures.push(`[browser] the browser check crashed: ${r.stdout.slice(-400)}`);
        emit(runId, "test.completed", { digest: b.digest, rival: e.rival, suite: "browser", name: "browser check runs", status: "failed", message: r.stdout.slice(-400) }, arcade.id);
      }
      for (const l of lines) {
        if (l.frame) {
          const png = await arcade.download(l.path);
          if (!png) continue;
          const key = `runs/${runId}/frames/${b.digest}/${l.frame}.png`;
          await vault.put(key, png, "image/png");
          v.frames.push(key);
          emit(runId, "browser.frame", { digest: b.digest, rival: e.rival, frame: l.frame, url: `/api/runs/${runId}/frames/${b.digest}/${l.frame}.png` }, arcade.id);
        } else if (l.suite) {
          l.status === "passed" ? v.browser.passed++ : v.browser.failed++;
          if (l.status !== "passed") v.failures.push(`[browser] ${l.name}: ${l.message}`);
          emit(runId, "test.completed", { digest: b.digest, rival: e.rival, suite: "browser", name: l.name, status: l.status, message: l.message }, arcade.id);
        }
      }
    }

    // 7. Score: gates, then hidden pass rate, then the critic.
    const scored = await Promise.all(finalists.map(async (e) => {
      const b = e.bundles.at(-1)!;
      const v = e.results.get(b.digest)!;
      const gates = v.universal.failed === 0 && v.browser.failed === 0 && v.browser.passed > 0;
      const hiddenTotal = v.hidden.passed + v.hidden.failed;
      const passRate = hiddenTotal ? v.hidden.passed / hiddenTotal : gates ? 1 : 0;
      if (live && gates) {
        const frames = (await Promise.all(v.frames.map((k) => vault.get(k)))).filter((f): f is Uint8Array => !!f);
        v.critic = await critique(prompt, frames, signal).catch(() => null);
      }
      const score = { rival: e.rival, style: e.style.label, digest: b.digest, gates, pass_rate: Math.round(passRate * 100) / 100,
                      contract: v.universal, hidden: v.hidden, browser: v.browser, critic: v.critic ?? null };
      emit(runId, "score", score, e.machine.id);
      return score;
    }));
    scored.sort((a, b) => Number(b.gates) - Number(a.gates) || b.pass_rate - a.pass_rate || (b.critic?.score ?? 0) - (a.critic?.score ?? 0));
    const winner = scored.find((s) => s.gates) ?? null;

    if (winner) {
      const share = await vault.share(`artifacts/${winner.digest}/play.html`);
      updateRun(runId, { winner: winner.digest, share_url: share });
      emit(runId, "winner", { ...winner, play_url: `/play/${winner.digest}` }, entries.find((e) => e.rival === winner.rival)?.machine.id);
      if (share) emit(runId, "share.created", { url: share, digest: winner.digest, expires_in_s: 604800 });
    } else {
      emit(runId, "no.winner", { reason: "no rival passed the contract and browser gates", scores: scored });
    }
    await retireAll(runId, machines);
    emit(runId, "run.finished", { winner: winner?.digest ?? null, total_ms: Date.now() - t0 });
    updateRun(runId, { status: winner ? "finished" : "failed" });
  } catch (err) {
    const msg = String((err as Error)?.message ?? err);
    emit(runId, signal.aborted ? "run.cancelled" : "run.failed", { reason: msg.slice(0, 600) });
    updateRun(runId, { status: signal.aborted ? "cancelled" : "failed" });
    await retireAll(runId, machines);
  } finally {
    controllers.delete(runId);
    await flushMirror(runId);
  }
}

async function retireAll(runId: string, machines: Machine[]) {
  const usage: Record<string, number | null> = {};
  for (const m of [...machines].reverse()) {
    usage[m.name] = await m.usageUsd().catch(() => null);
    await m.retire().catch(() => {});
    emit(runId, "machine.retired", { name: m.name, usd: usage[m.name] }, m.id);
  }
  const known = Object.values(usage).filter((u): u is number => typeof u === "number");
  emit(runId, "usage", { machines: usage, total_usd: known.length ? known.reduce((a, b) => a + b, 0) : null });
}

async function uploadBundle(m: Machine, b: Bundle) {
  const dir = `/work/b/${b.digest.slice(0, 12)}`;
  for (const f of BUNDLE_FILES) await m.upload(`${dir}/${f}`, b.files[f]);
}

function parseLines(stdout: string): any[] {
  return stdout.split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

/** Fixture mode stand-in for a rival builder: recolor the Snake per style, so rivals differ visibly. */
async function restyleFixture(m: Machine, style: string) {
  const palettes: Record<string, [string, string, string, string]> = {
    neon: ["#39ffb6", "#b8fff0", "#ff4fd8", "#0b0f1e"],
    cozy: ["#ffb347", "#ffe0a3", "#ff6f61", "#2b1d2e"],
    zen: ["#e8e4da", "#ffffff", "#d9534f", "#1c1c1c"],
    toxic: ["#a6ff00", "#eaffb0", "#ff00aa", "#050805"],
  };
  const [body, head, food, bg] = palettes[style] ?? palettes.neon;
  const main = new TextDecoder().decode((await m.download(`${GAME_DIR}/main.js`))!);
  await m.upload(`${GAME_DIR}/main.js`, main.replaceAll("#39ffb6", body).replaceAll("#b8fff0", head)
    .replaceAll("#ff4fd8", food).replaceAll("#0b0f1e", bg));
  await new Promise((r) => setTimeout(r, 300 + Math.random() * 900));
}
