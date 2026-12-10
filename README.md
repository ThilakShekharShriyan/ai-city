# AI City

**Ask for any game. A city of Firecracker microVMs on [Archil](https://archil.com) builds it, forks itself into rival studios, tests every version in sealed labs, plays each one in a real browser, and gives you the winner.**

Every building in the 3D city is a live Archil sandbox. You watch it boot, fork, work, pass parcels of code between buildings, and shut down.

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

## Measured on Archil (aws-us-east-1)

From `npm run doctor` and real runs:

| Operation | Time |
|---|---|
| Create sandbox (warm image) | ~1.0–2.0 s |
| Exec (warm) | ~80 ms |
| Fork a running sandbox | ~1.6 s each, done in parallel after one ~3.7 s pause |
| Disk put / append / get / share | 90–560 ms |
| Chromium browser check inside a microVM | ~4.3 s |
| Full run, fixture builder, 2 rivals | 44 s, **$0.009** compute |
| Full run, Claude builders, 2 rivals | 3 min 47 s, **$0.038** compute |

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
| 4 | `AI_CITY_FIXTURE=1 npm run city -- "neon snake"` | the whole pipeline on Archil, with no model spend | ~$0.01 |
| 5 | `AI_CITY_BACKEND=local npm run city -- "any game"` | the Claude agents, with your Mac as the machines | model tokens |
| 6 | `npm run city -- "any game"`, or the **Build game** button in the UI | everything, for real | model tokens + ~$0.05 |

In the UI:

- Click any building to see its sandbox id, image, boot and fork time, agent actions, files, tests, frames and cost.
- Click a timeline marker to jump to its building.
- **Past runs → disk** replays a run from the event log stored on the Archil disk.
- **▶ Play** opens the winner from a separate origin with a strict CSP, inside a sandboxed iframe.

## Safety

- Model keys stay on the host. Sandboxes only receive files and commands.
- Generated games are served from a separate origin (`:8788`) with `default-src 'none'` and `connect-src 'none'`, in an `<iframe sandbox="allow-scripts">`.
- In local mode, the agent's `run` tool only allows `node <file>`.
- Sandboxes are labelled per run, have a 1-hour TTL with `onTimeout: delete`, and are cleaned up on startup.
