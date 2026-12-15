# AI City: a game studio built out of forking Archil microVMs

**Type a game idea. A Claude agent builds a foundation inside an Archil sandbox, then Archil forks that VM (its memory plus a copy-on-write branch of its disk) into 4 rival studios. Every build lands on an Archil disk under its SHA-256. A sealed test lab and a headless-Chromium arcade mount that disk read-only and re-verify every byte. When a rival breaks, the city forks the frozen foundation moment again, cross-checks its files against a 19 ms disk checkpoint, and has that slot playable again in about 9 seconds.**

You watch all of it as a 3D city, where every building is a live microVM. Then every machine shuts down. A full run costs about 1–2¢ of Archil compute with the fixture builder, 4–8¢ with Claude builders (model tokens extra).

![Rewind: a fresh fork of the frozen workshop replaces the broken rival](docs/rewind.gif)

**▶ Demo video (4:30): https://youtu.be/b6zS4wK88cI**

## Why this needs Archil

A normal container platform can't do the three things this city is built on:

1. **Fork a VM, memory included.** The workshop builds the foundation, pauses once, and is forked into N rivals in parallel, about 1.8 s each. It then *stays* paused as a perfect snapshot of the foundation moment.
2. **Checkpoint a disk in milliseconds.** The foundation is published to the run's warehouse disk and checkpointed. The checkpoint command takes about 19 ms.
3. **Branch and mount that checkpoint in a running VM in under a second.** A branch takes about 100 ms; mounting it read-only takes about 600 ms.

Together they make **time travel for agents**. A crashed rival isn't a dead rival. The city forks the paused workshop again for a fresh VM at the foundation moment, and checks its files against the disk checkpoint, mounted from a branch. The two independent snapshots, one of compute and one of storage, must agree byte for byte. Then Chromium plays the result. Measured over 9 rewinds: 9 matched and 9 came back playable.

## What happens in a run

```
 prompt ─▶ WORKSHOP (Claude) ── builds foundation ──▶ publish + checkpoint ──▶ WAREHOUSE DISK (per run)
              │ pause once, fork ×4 (memory + disk)                          foundation/  bundles/<sha256>/
              ▼                                                                    │ read-only mounts
    Neon   Cozy   Zen   Toxic  ── each build ──▶ publish ───────────────────────────┤
                                                                        ┌──────────┴──────────┐
                     EXAMINER writes hidden tests ─────────────────▶ TEST LAB              ARCADE (Chromium)
                                                                  re-hash, test         re-hash, play, frames
   a rival breaks? ─▶ fork the paused workshop again + mount branch "rewind-<style>" of the checkpoint
                      ─▶ VM digest = checkpoint digest ─▶ lab ─▶ arcade ─▶ back in the race
   winner ─▶ scored on gates, hidden tests and a vision critic ─▶ every VM retired, cost recorded
```

1. **Workshop.** A Claude agent writes `DESIGN.md` and a plain, working foundation that passes the public contract.
2. **Fork.** The workshop pauses and is forked into rivals (Neon, Cozy, Zen, Toxic). Each continues in its own style with a clone of the agent's conversation.
3. **Warehouse.**
   - Every build is written to the run's own Archil disk under its digest.
   - The lab and the arcade mount the disk **read-only**.
   - Before using a build, each runs `archil invalidate-cache` and recomputes the digest from what it reads through the mount: 173 reads so far, 0 mismatches.
   - Builders never mount the disk, which keeps them forkable (Archil refuses to fork a running VM with mounted disks).
4. **Examiner and Test Lab.** A second agent writes hidden tests from `DESIGN.md`. The lab runs them in a permission-sandboxed runner the game can't read or fool ([SECURITY.md](SECURITY.md)).
5. **Arcade.** Headless Chromium inside a microVM loads each game, checks that the canvas isn't blank, presses keys, and captures frames.
6. **Rewind.** Any rival whose last build fails the gates, or that never produced one, is replaced by a fresh fork of the paused workshop. That fork is cross-checked against a branch of the checkpoint, as described above. The **chaos monkey** switch in the UI breaks one rival on purpose, so you can watch it happen.
7. **Score.** Gates come first, then the hidden-test pass rate, then a vision critic. Every event goes to SQLite and is appended to an Archil disk, so any run can be replayed from the disk alone.

## Archil features used

| Feature | Where |
|---|---|
| Sandboxes (`createSandbox`, labels, `maxTtlSeconds`, `onTimeout: delete`), custom images | every building |
| **`pause()` + `fork()`**, in parallel from one snapshot | workshop → rivals, and again for every rewind |
| **Per-run disk** (`createDisk`) with **read-only mounts** shared by two sandboxes, plus `archil invalidate-cache` handoffs | warehouse → lab, arcade |
| **Checkpoints** (`archil checkpoints create` via `disk.exec`) | the foundation moment |
| **Branches** (`createBranch`) + `archil mount --branch --read-only` with a per-disk token (`createToken` / `removeTokenUser`) | rewind cross-check |
| **Egress policy** (`updateNetwork`): deny all for builders, Archil disk endpoints only for readers; inherited by forks | every building |
| Disk objects: `putObject`, `appendObject`, `getObject`, `listObjects`, `listBranches`, `share` | artifacts, event log, frames, live file browser |
| `exec`, `files.uploadFile` / `downloadFile` | agents' tools, frames |
| Usage API, read again once it settles | cost per building |
| `listSandboxes({labels})`, TTL cleanup of old warehouse disks | crash-safe cleanup |

## Measured

All numbers are from real runs on Archil (aws-us-east-1). The full table, with n, median, p90, min and max, is in **[RESULTS.md](RESULTS.md)**, generated by `npm run bench`.

| | Median |
|---|---|
| Fork the paused workshop into a rival (in parallel) | 1.82 s |
| Disk checkpoint (command time / round trip) | 19 ms / 158 ms |
| Branch from the checkpoint | 104 ms |
| Mount a branch read-only in a running VM | 605 ms |
| Rewind, broken until playable in Chromium (fork, files = checkpoint, branch, mount, lab, browser) | 9.4 s |
| Lock a sandbox's egress | 99 ms |
| Full run, fixture builder, 3 rivals | 44 s, $0.014 |
| Full run, Claude builders, 2–4 rivals | 3–6 min, $0.04–0.08 compute (model tokens extra) |

## What we learned about Archil

Things we learned building this, and what we did about each:

- **A running VM with mounted disks can't fork** (`sandbox_fork_mounted`). So builders never mount anything. Disk work happens in readers and in `disk.exec`.
- **Read-only mounts cache directory listings.** A new file wasn't visible for more than 14 s. After `archil invalidate-cache` it shows up in 90–190 ms, so every handoff calls it.
- **A branch isn't a security boundary.** A mount token reaches every branch of its disk, so each run gets its own disk, and its token is revoked at the end.
- **Shared pages are served with scripts disabled.** The share link is the winner's source; games are played from our own sandboxed origin.
- **Usage lags about a minute.** Costs are read again after the run settles.

Open questions we asked Archil are in [QUESTIONS_FOR_ARCHIL.md](QUESTIONS_FOR_ARCHIL.md).

## Run it

You need Node 24+ (for the built-in `node:sqlite`), an Archil API key, and either an Anthropic API key or the fixture builder.

```bash
npm install
cp .env.example .env     # ARCHIL_API_KEY, ARCHIL_REGION=aws-us-east-1, ANTHROPIC_API_KEY (or: ant auth login), RIVALS=4
npm run server           # API :8787, game preview origin :8788
npm run web              # http://localhost:5173
```

No model key? Run `AI_CITY_FIXTURE=1 npm run server`. A deterministic builder replaces Claude, and everything else runs for real on Archil.

## Test it

| Command | What it proves | Cost |
|---|---|---|
| `npm run preflight` | typecheck, test harness, security check, warehouse spike, a chaos city on Archil, no leftover sandboxes | ~$0.03 |
| `npm run doctor -- --arcade` | your Archil account: create, exec, fork, isolation, disk, share, Chromium in a microVM, cleanup | ~$0.01 |
| `npm run spike:warehouse` | shared read-only mounts, checkpoint, branch isolation, recovery that Chromium plays | ~$0.01 |
| `AI_CITY_FIXTURE=1 npm run city -- --chaos=zen "neon snake"` | the whole pipeline on Archil, including a rewind, with no model spend | ~$0.02 |
| `npm run bench -- --runs=6` | repeated chaos runs, aggregated into RESULTS.md | ~$0.10 |
| `npm run city -- "any game"`, or **Build game** in the UI | everything, for real | model tokens + ~$0.08 |

In the UI:
- Click any building to see its VM id, image, mounts, network policy, timings, agent actions, tests, frames and cost.
- Click the **Warehouse** to see the checkpoint, branches, verified reads and rewinds, and to browse the real files on the Archil disk.
- `?replay=<run id>&speed=5` replays any run.

## Safety

The public deployment needs invite codes for live builds and caps concurrency, daily runs and per-visitor runs. Builders have no internet, and hidden tests are sealed from the games they judge. Details are in [SECURITY.md](SECURITY.md); deployment is in [DEPLOY.md](DEPLOY.md).
