# AI City: build plan (Archil Holiday Hackathon)

Deadline: **Mon Dec 14, 11:59pm PT**. Target: post on X by noon PT. Today is Thu Dec 10.

## 1. What we're building

You type any game idea: "a neon breakout where bricks fight back."

A miniature city lights up. Each building is a **real Archil Firecracker microVM**.

| Step | What happens |
|---|---|
| 1 | The **Examiner** writes hidden tests for the game before any code exists. |
| 2 | The **Workshop** sets up the project. Then it **forks while running into 3 rival workshops**, each building the game in a different style. |
| 3 | The **Test Lab** runs the hidden tests on every rival. |
| 4 | The **Arcade** plays each game in headless Chromium. |
| 5 | The best-tested game opens in the arcade, ready for you to play. |
| 6 | The machines shut down. The game, test report and replay stay on an Archil disk, with a share link. |

**Pitch line for the README and video:** "A 3-week Firecracker plan became a 3-day build, because Archil is the VM supervisor. Forking a running workshop into 3 rivals costs about 1 second."

## 2. Why "any game" works (hybrid)

The test lab can only judge a game it knows how to check. Three layers make an open prompt testable:

| Layer | Who writes it | Applies to | What it checks |
|---|---|---|---|
| **Universal contract checks** | Us, hand-written | every game | `game.js` imports with no DOM, has no `Math.random`/`Date`/timers, is deterministic (same seed and inputs give the same states), `restart()` resets to the initial state, 2,000 random-input ticks don't throw, state changes over time and with input, `getState()` is JSON-serializable |
| **Examiner tests (hidden)** | The Examiner agent, written *before* the build and never shown to the rival builders | every game | Game-specific rules from the prompt ("hitting a brick adds score", "the ball bounces off the paddle") |
| **Showcase suites** | Us, hand-written | Snake, Breakout, 2048, Flappy | Precise rule tests, so the live demo is reliable |
| **Browser checks** (Arcade) | Us, hand-written | every game | The page loads, there are no console errors, the canvas isn't blank, frames change, key presses change what's drawn compared with a no-input run |

**Scoring:**
- Browser and universal checks are **hard gates**.
- Then comes the share of Examiner or showcase tests passed.
- Ties are broken by a **critic**: Claude looks at 3 Arcade screenshots and scores the polish from 1 to 10.

Examiner tests count as a score, not a gate, so one bad generated test can't sink everything.

### Generic game contract (`game/CONTRACT.md`)

Every game is four files: `index.html` (with `<canvas id="game">`), `style.css`, `game.js` (pure logic) and `main.js` (rendering and input).

```js
export const ACTIONS = ["left", "right", "up", "down", "fire"]; // the subset this game uses
export const KEYMAP = { ArrowLeft: "left", ... };
export function createGame({ seed, width, height }) -> {
  getState(),     // a plain JSON object, game-specific, but always includes { score, over }
  input(action),  // one of ACTIONS
  tick(),         // advance one fixed step (no wall-clock time)
  restart(),
}
```

At ship time, the bundle is also **inlined into one `play.html`**, which gives a single digest, a single share URL and a single iframe.

## 3. Archil features used (and why each matters)

| Feature | Where | Why it isn't generic |
|---|---|---|
| **Persistent sandboxes** (Firecracker, KVM) | All buildings | Replaces the original plan's KVM host, supervisor, jailer, vsock and guest worker |
| **Fork a running sandbox** | Base workshop to 3 rivals | Memory, the running preview server and the scaffold all come along. Each rival cold-starts from the same moment in about 1 s. **This is the money shot.** |
| **Labels + list** | Every sandbox carries `app=ai-city, run=<id>, role=<role>` | Crash recovery: on startup, delete any sandbox whose run isn't active (stop first, deepest fork first) |
| **Disk + S3 object API** | `ai-city-vault` disk | Artifacts by SHA-256 digest, screenshots and test reports |
| **`appendObject`** | `runs/<id>/events.jsonl` | The event log is appended live to the disk, so replay works with every VM off, even from another machine |
| **Create Share URL** | The winning `play.html` | A 7-day public link to play the game |
| **Get Sandbox Usage** | Every machine | The real cost per run is shown in the UI ("this game cost $0.03 of compute") |
| Egress firewall (paid plans) | Test Lab and Arcade | `default: deny`. Generated code runs with no network. Model keys stay on the host and never enter a VM. |

## 4. Architecture

```
web (Vite + React + React Three Fiber)  ──SSE──▶  server (Node + Hono, :8787)
                                                   ├─ orchestrator (one run = state machine)
                                                   ├─ agents: examiner, builder (Claude, host-side loop)
                                                   ├─ archil.ts (sandbox lifecycle, labels, cleanup)
                                                   ├─ store: node:sqlite (runs, events) + disk mirror
                                                   └─ preview origin :8788 (cookie-free, CSP, sandboxed iframe)
Archil:  [examiner-lab] [workshop-base] ─fork→ [rival-a][rival-b][rival-c]  [test-lab]  [arcade]   disk: ai-city-vault
```

- **Model calls stay on the host.** Agents run a manual Messages API tool loop with `claude-opus-5-5`. Its tools (`write_file`, `read_file`, `run`) execute inside that agent's sandbox through `sandbox.exec` and `files.uploadFile`. A Messages API loop fits because we host the compute on Archil.
- **Conversations fork with the sandbox.** At fork time, the orchestrator deep-copies the base builder's message history. Each rival gets that copy plus its own style directive ("classic arcade", "neon synthwave", "minimal zen").
- **Events:** `{run_id, seq, elapsed_ms, type, instance_id, payload}`.
  - `seq` sets the order.
  - `elapsed_ms` drives animation.
  - SSE resumes with `Last-Event-ID`.
  - Logs are capped and kept separate from lifecycle events.
- **Digest contract:** the test report records the digest it tested, and the Arcade and play link serve that exact digest.

### Event types (these drive both the live view and replay)

- `run.created`
- `machine.booting` / `machine.ready` / `machine.retired` / `machine.failed`
- `machine.forked {from, to[]}`
- `agent.action {tool, summary}`
- `file.changed {path, bytes}`
- `artifact.created {digest, from}`
- `parcel.sent {digest, from, to}`
- `test.completed {name, status, ms, evidence?}`
- `browser.frame {digest, png}`
- `score {digest, gates, pass_rate, critic}`
- `winner {digest}`
- `share.created {url}`
- `usage {instance_id, usd}`
- `run.finished` / `run.failed`

## 5. Run pipeline

1. **`run.created`**: the prompt and a seed. If the prompt matches a showcase game, attach its hand-written suite.
2. **Examiner and Workshop base boot in parallel.**
   - The **Examiner** (Claude) writes `examiner.test.mjs` against the contract and runs it against a stub to catch syntax errors. The test file stays on the host and is **never shown to builders**.
   - The **Workshop base** uploads the starter scaffold and `CONTRACT.md`. The builder agent writes `DESIGN.md` (rules, controls, `getState` shape) and a skeleton, and starts a preview server as a service.
3. **Fork:** the base is copied 3 times while running (`machine.forked`). Each rival continues its cloned conversation with its own style directive, building and self-checking with `node --check` and the public universal checks. Then the base is stopped.
4. **Collect:** the host downloads the 4 allowlisted files from each rival by name (no archives, so no path-traversal risk). It inlines them into `play.html`, computes the SHA-256, stores both on the disk, and sends `artifact.created` and `parcel.sent`.
5. **Test Lab:** one sandbox, firewall deny, with each bundle uploaded under `/work/<digest>/`. It runs the universal, examiner and showcase suites with a JSON reporter (`node:test`, no dependencies) and emits `test.completed` events.
6. **One repair round:** a rival that fails a gate gets the failing assertion names and messages (not the test source). It repairs, and the new bundle gets a new digest and is retested.
7. **Arcade:** a Playwright image sandbox, firewall deny after setup. For each bundle it serves files from a tiny Node static server, runs the browser checks, and captures 3 frames. Those become `browser.frame` events, shown in the arcade window.
8. **Score:** gates, then pass rate, then the critic (Claude vision on the frames). Then `winner`, followed by `share.created`.
9. **Retire:** stop and delete all sandboxes, deepest first. Record usage. `run.finished`.

**Peak concurrency:** 3 rivals + examiner + test lab + arcade = 6 sandboxes. That fits Developer (20) but **not Free (5)**. On Free we'd set the rival count to 2.

## 6. City design (from the original plan, adjusted)

- **Isometric plaza at blue hour.** Buildings:
  - Examiner's Office: small, with a sealed envelope that holds the hidden tests
  - Workshop: sawtooth roof. **At the fork it splits into 3 workshops that slide apart.** This is the hero animation.
  - Test Lab: tiles and indicator lamps, one row per rival
  - Arcade: a marquee whose window shows a live Chromium frame and becomes the playable iframe
- **Parcels:** one per real handoff, labelled with a short digest.
- **Inspector** (right side): shows the output first.
  - Workshop: the files and the latest agent action
  - Lab: each assertion
  - Arcade: frames and the play button

  Logs and cost sit in secondary tabs.
- **Bottom timeline:** one marker per event. Click a marker to select its building.
- **Replay** button, labelled **Replay**. It works with no keys and no VMs, and plays from a run stored on the disk or a bundled fixture.
- **Palette:** midnight `#101827`, slate `#33445B`, ivory `#F4EBDD`, amber `#FFBC66`, mint `#69D9B0`, coral `#FF786F`.
- **Type:** Geist and IBM Plex Mono.

## 7. Repository layout

```
ai-city/
  server/  index.ts  orchestrator.ts  archil.ts  store.ts  agents/{builder,examiner,critic}.ts  bundle.ts  cleanup.ts
  web/     src/{App.tsx, city/*, inspector/*, timeline/*, replay.ts}
  game/    CONTRACT.md  starter/  showcase/{snake,breakout,2048,flappy}/{fixture/, suite.test.mjs}
  checks/  universal.test.mjs  browser-check.mjs  reporter.mjs
  scripts/ doctor.ts  bench.ts  record-fixture.ts
  fixtures/replay-*.json
  README.md  PLAN.md  .env.example
```

`game/fixture/*` (Snake, already written) moves to `game/showcase/snake/fixture/` and gets updated to the generic contract.

## 8. Schedule

| When | Deliverable | Done when |
|---|---|---|
| **Thu (today)** | `.env` with keys. `npm run doctor`: create sandbox, exec, fork a running sandbox, stop, delete, with timings. Spike: a Playwright image boots as `baseImage` and headless Chromium screenshots the Snake fixture. | doctor passes; a fork-latency number is measured on your account |
| **Thu night / Fri AM** | Headless pipeline with a **fixed** game (no LLM): workshop, collect + digest, test lab, arcade, retire. Events in SQLite + disk append. | one CLI run produces matching digests, frames and zero leftover sandboxes |
| **Fri** | Builder agent + fork into 3 rivals + Examiner + one repair round + scoring + share URL | a typed prompt produces 3 tested games and a winner |
| **Sat** | Web city: scene, fork animation, parcels, inspector, timeline, SSE, replay, play iframe on the preview origin | someone new can tell which machine is working |
| **Sun** | Showcase suites (Breakout, 2048, Flappy), critic, cost display. `bench.ts` numbers in the README, architecture diagram. Record the 2–3 min video plus a replay fixture as backup. | 3 clean live runs in a row |
| **Mon AM** | Repo public, YouTube unlisted, X post with @archildata #ArchilHolidayHack | live by noon PT |

**Cut order if behind:**
1. critic
2. extra showcase suites
3. repair round
4. share URL
5. rivals down to 2

**Never cut:** the fork, digests and replay.

## 9. Risks and Day-1 spikes

| Risk | Check | Fallback |
|---|---|---|
| Chromium in a Firecracker sandbox (`/dev/shm`, sandboxing) | Spike with `--no-sandbox` and `--disable-dev-shm-usage` | Desktop sandbox screenshots |
| Fork of a running sandbox is slow or fails | `doctor` measures it | Stop the base, then fork (cold boot, about 1 s per the docs) |
| Model latency makes the video drag | Effort `medium`; rivals run in parallel; inspector shows the latest real action and elapsed time | Use a replay fixture for the video, clearly labelled Replay |
| Examiner writes wrong tests | Run them against a stub for syntax; they only count toward the score | Showcase suites for the demo prompt |
| Plan limits | doctor reads the plan from Get Subscription | Fewer rivals |
| Stale sandboxes cost money | `cleanup.ts` on startup plus an `onTimeout: "delete"` TTL on every sandbox | — |

## 10. Verification

- `npm run doctor`: lifecycle, fork and cleanup all succeed, and timings are printed.
- `npm test`: the universal checks pass on all showcase fixtures and **fail on deliberately broken variants**:
  - uses `Math.random`
  - doesn't restart properly
  - has a blank canvas
  - throws in `tick`
- `npm run run -- "neon snake"` (headless): digests in the test report equal the digests the arcade loaded, and `listSandboxes({labels:{app:"ai-city"}})` is empty afterwards.
- Browser: refresh mid-run and the state is rebuilt from SSE with no duplicates. Cancel mid-handoff and the run ends with no playable partial artifact. Replay works with `ARCHIL_API_KEY` unset.
