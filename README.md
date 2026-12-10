# AI City

**Ask for any game. A city of Firecracker microVMs on [Archil](https://archil.com) builds it, forks itself into rival studios, tests every version in sealed labs, plays each one in a real browser, and gives you the winner.**

Every building in the 3D city is a live Archil sandbox, and the warehouse in the middle is an Archil disk. You watch the buildings boot, fork, work and pass code through the shared disk. A rival that breaks is rewound from a disk checkpoint in front of you. At the end, everything shuts down.

<!-- TODO: GIF / YouTube link -->

## What happens when you click "Build game"

```
                 ┌────────────┐  fork while running (memory + disk + agent conversation)
 prompt ───────▶ │  Workshop  │ ───────────────┬───────────────┬───────────────┐
                 │ (Claude)   │                ▼               ▼               ▼
                 └─────┬──────┘          Rival: Neon     Rival: Cozy  …  Rival: Toxic
                       │ DESIGN.md             │ bundle (sha256)  │               │
                       ▼                       ▼                  ▼               ▼
                 ┌────────────┐  hidden  ┌──────────────────────────────────────────┐
                 │  Examiner  │ ───────▶ │ Test Lab: contract + hidden + showcase   │──▶ failures only ──▶ 1 repair round
                 └────────────┘  tests   └──────────────────────────────────────────┘
                                                            │ passing bundles
                                                            ▼
                                         ┌──────────────────────────────────────────┐
                                         │ Arcade: headless Chromium plays each game │──▶ frames + vision critic
                                         └──────────────────────────────────────────┘
                                                            │
                         winner ──▶ Archil disk: artifacts/<sha256>/play.html ──▶ share link ──▶ every VM retired
```

1. **Workshop** (an Archil sandbox). A Claude agent writes `DESIGN.md` and a plain, working foundation that passes the public contract checks.
2. **Live fork.** The workshop pauses once, then forks into N rivals **while it is running**. Each rival inherits the disk, the memory and the agent's conversation, then continues in its own style.
3. **Examiner.** While the rivals build, a second agent writes *hidden* tests from `DESIGN.md`. Builders never see these tests, only failure messages.
4. **Test Lab** (a separate sandbox). It runs the contract, hidden and showcase suites on each content-addressed bundle.
5. **Arcade** (a Playwright sandbox). Headless Chromium inside a microVM loads each game, checks that the canvas isn't blank, presses keys (an A/B seeded comparison), and captures frames.
6. **Scoring.** Gates come first, then the hidden-test pass rate, then a vision critic. The winner's single-file `play.html` is written to an **Archil disk** with a share link. Every sandbox is retired and its cost recorded.
7. **Replay.** Every event is in SQLite *and* appended to `runs/<id>/events.jsonl` on the Archil disk, so any run can be replayed from the disk alone.

## The warehouse: Archil storage doing real work

Each run gets its own **Archil disk**, the warehouse. It's where builds live between buildings:

```
 workshop ─┐                                     ┌─ read-only mount ─ Test Lab  (digest verified)
 rivals ───┼─ putObject ─▶  WAREHOUSE DISK  ─────┤
           │  (no mount)    foundation/          └─ read-only mount ─ Arcade    (digest verified)
           │                bundles/<sha256>/
           │                │ checkpoint "foundation"   (~20 ms on the server)
           │                └─ branch "rewind-zen"      (~90 ms) ── archil mount --branch ──▶ Arcade
```

- **Publish.** The orchestrator writes every build to the disk under its SHA-256 digest.
- **Verified reads.** The lab and the arcade each **mount the disk read-only**. Before testing anything, each one runs `archil invalidate-cache` and recomputes the digest *from the bytes it reads through the mount*. The inspector shows every check: `lab: acc0cf6a = acc0cf6a`.
- **Checkpoint.** The foundation is checkpointed through `disk.exec`, a throwaway VM with the disk mounted. No city building needs a writable mount.
- **Rewind.** When a rival ends up broken (its renderer crashed, or it never produced a game):
  1. a **branch** is created from the `foundation` checkpoint;
  2. the arcade mounts that branch with `archil mount --branch`;
  3. the arcade confirms the digest equals the foundation's and plays it again in Chromium.
  
  The three timings are shown separately: branch, mount, and time until playable.
- **Chaos monkey.** A demo switch in the UI breaks one rival on purpose, so you can watch the recovery.
- **Why builders never mount.** The workshop and rivals never mount the warehouse and never hold its credential. Archil refuses to fork a sandbox with mounted disks (`sandbox_fork_mounted`), and a branch isn't a security boundary. Keeping builders mount-free keeps the live fork possible and keeps builders out of each other's work.
- **Retention.** The disk is kept for 24 h, so you can browse the real files in the inspector. Then it is deleted.

## Archil features used

| Feature | Where |
|---|---|
| Persistent sandboxes (`createSandbox`, labels, `maxTtlSeconds`, `onTimeout: delete`) | every building |
| **Fork a running sandbox** + `pause()` | workshop → rivals |
| `exec`, `files.uploadFile` / `downloadFile` | agents' tools, parcels between buildings |
| Custom images (`node:24`, `mcr.microsoft.com/playwright`) | lab / arcade |
| Disk object API: `putObject`, `appendObject`, `getObject`, `share` | artifacts, event log, frames, share links |
| Sandbox usage API | per-building cost |
| `listSandboxes({labels})` + delete | crash-safe cleanup on startup |
| **Per-run disk** (`createDisk`), **read-only mounts** shared by two sandboxes, `archil invalidate-cache` handoffs | the warehouse → lab, arcade |
| **Checkpoints** (`archil checkpoints create` via `disk.exec`) | foundation snapshot |
| **Branches** (`disk.createBranch`) + `archil mount --branch` with a per-disk token | rewinding a broken rival |
| `listObjects` / `getObject` / `listBranches` | the inspector's live file browser |
| **Egress policy** (`updateNetwork`: deny all except Archil storage) | workshop (inherited by every fork), lab, arcade |

## Measured on Archil (aws-us-east-1)

The full table, with n, median, p90, min and max for every step, is in **[RESULTS.md](RESULTS.md)** (`npm run bench`). Highlights:

| Operation | Time |
|---|---|
| Create sandbox (warm image) | ~1.0–2.0 s |
| Exec (warm) | ~80 ms |
| Fork a running sandbox | ~1.6 s each, done in parallel after one ~3.7 s pause |
| Disk put / append / get / share | 90–560 ms |
| Chromium browser check inside a microVM | ~4.3 s |
| Disk checkpoint | **18–23 ms** on the server (~140 ms round trip) |
| Branch from a checkpoint | **84–116 ms** |
| Mount a branch inside a sandbox | 0.36–0.84 s |
| Rewind: branch, mount, digest check, then Chromium passes | **4.7–5.8 s** |
| New file visible through a read-only mount after `invalidate-cache` | 0.09–0.19 s (without it, over 14 s) |
| Lock a sandbox's egress | ~95 ms |
| Full run, fixture builder, 2 rivals | 44 s, **$0.009** compute |
| Full run, Claude builders, 2 rivals | 3 min 47 s, **$0.038** compute |
| Full run, Claude builders, 4 rivals | 5 min 44 s, **$0.082** compute, 92/92 checks |

## Run it

Requires Node 24+ (it uses the built-in `node:sqlite`).

```bash
npm install
npx playwright install chromium     # only needed for local mode
cp .env.example .env                # then fill in your keys
```

`.env`:

```
ARCHIL_API_KEY=key-...
ARCHIL_REGION=aws-us-east-1
ANTHROPIC_API_KEY=sk-ant-...      # or: ant auth login
RIVALS=4
```

```bash
npm run server     # API :8787, game preview origin :8788
npm run web        # city UI :5173  → open http://localhost:5173
```

## How to test it

From cheapest to most complete:

| # | Command | What it proves | Cost |
|---|---|---|---|
| 1 | `node checks/run.mjs game/showcase/snake/fixture checks/universal.mjs game/showcase/snake/suite.mjs` | the test harness (13 checks) | free |
| 2 | `node checks/browser-check.mjs game/showcase/snake/fixture /tmp/frames` | Chromium checks locally (6 checks) | free |
| 3 | `npm run doctor -- --arcade` | your Archil account: create, exec, fork-while-running, isolation, disk, share, Chromium in a microVM, cleanup | ~$0.01 |
| 4 | `npm run spike:warehouse` | warehouse primitives on Archil: shared read-only mounts, checkpoint, branch isolation, recovery that Chromium plays | ~$0.01 |
| 4b | `npm run bench -- --runs=6` | repeated fixture runs on Archil with the chaos monkey, aggregated into RESULTS.md | ~$0.08 |
| 5 | `AI_CITY_FIXTURE=1 npm run city -- --chaos=cozy "neon snake"` | the whole pipeline on Archil, including a rewind, with no model spend | ~$0.01 |
| 6 | `AI_CITY_BACKEND=local npm run city -- "any game"` | the Claude agents, with your Mac as the machines | model tokens |
| 7 | `npm run city -- "any game"`, or the **Build game** button in the UI | everything, for real | model tokens + ~$0.08 |
| 8 | `npx tsx scripts/security-check.ts http://localhost:8787 http://localhost:8788` | the public-hosting protections | free in fixture mode |

In the UI:

- Click any building to see its sandbox id, image, mounts, network policy, boot and fork time, agent actions, files, tests, frames and cost.
- Click the **Warehouse** to see:
  - the checkpoint and branch timings;
  - every verified read;
  - the rewinds;
  - a **live file browser over the Archil disk**: click any file to read it with its SHA-256.
- Set **chaos monkey** to break one rival on purpose, then watch it get rewound.
- Click a timeline marker to jump to its building.
- **Past runs → disk** replays a run from the event log stored on the Archil disk.
- **▶ Play** opens the winner from a separate origin with a strict CSP, inside a sandboxed iframe.

## Safety

AI City is built to be hosted publicly. Live builds spend real money, so the server fails closed. Details and a launch checklist are in [DEPLOY.md](DEPLOY.md).

- **Who can build.**
  - Live builds need an invite code (`AI_CITY_ACCESS_CODES`, compared in constant time).
  - With `AI_CITY_PUBLIC=1` and no codes, live builds are closed and replays stay open.
  - `AI_CITY_BUILDS_DISABLED=1` is a kill switch.
  - A public server without the Archil backend refuses live builds, so agent commands never run on the host.
- **How much.** A concurrency cap, a rolling daily budget and a per-visitor hourly limit (IPv6 grouped by /64). All return 429 with `Retry-After`.
- **Whose run.** Each run gets an owner token, returned once; only its SHA-256 is stored. Cancelling requires the token.
- **Privacy.** The public run list shows only finished runs with a winner, and internal fields never leave the server. Run ids carry about 82 random bits.
- **Input.**
  - JSON only, 8 KB body cap.
  - Prompts are 3–300 characters, with control and bidi characters stripped.
  - Prompts with links, logins, payments or personal data are refused: AI City only builds games.
- **Isolation.**
  - Model keys stay on the host; sandboxes only receive files and commands.
  - Generated games are served from a separate origin, which in production must be a separate domain. That origin has a strict CSP (`default-src 'none'`, `connect-src 'none'`, `form-action 'none'`), and games run in an `<iframe sandbox="allow-scripts">`.
  - The app has its own CSP with `frame-ancestors 'none'`.
  - In local mode, the agent's `run` tool only allows `node <file>`.
- **Network.** The workshop and lab are locked to *deny all egress except Archil storage* as soon as they boot. Every rival inherits the lock through the fork. The arcade is locked right after it installs Playwright. Untrusted game code never has the internet.
- **Hidden tests stay hidden.**
  - The lab's test runner imports the untrusted `game.js`, so it runs under **Node's permission model**. It can read only the checks and the bundle under test: no child processes, no workers, no writes.
  - Hidden suites never sit where the game can read them. A separate packer sends them over stdin, and they are evaluated without a file path or URL, so they don't appear in stack traces.
  - Failure messages going back to a builder are capped, and any text copied from a hidden suite is redacted.
  - Hidden tests are never on the warehouse disk.
- **Machines.** Sandboxes are labelled per run, have a 1-hour TTL with `onTimeout: delete`, and are swept on startup.
- **Verified.**
  - `scripts/security-check.ts` asserts all of the above against a running server, in open, invite-code, closed and kill-switch modes.
  - Run it against a deployment with `--no-builds`.
