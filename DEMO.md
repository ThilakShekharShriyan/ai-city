# Demo kit

Everything needed to record the video, post on X and rehearse.

## Before you record (rehearsal)

```bash
npm run server      # terminal 1
npm run web         # terminal 2
npm run preflight   # terminal 3: typecheck, harness, malicious-game check, security check, warehouse spike,
                    # a chaos city on Archil (must rewind and pick a winner), no sandboxes left.
```

If the preflight passes, the live demo works. Then:

1. Record a **fresh live run**: "2048 but the tiles are planets", 4 rivals, chaos monkey on **break Zen**. It takes about 5 minutes and costs about 8¢ of compute plus model tokens. (One is already recorded: `run_mxi99g23bf35xjxn3br0bcct`.)
2. Record a clean take of its replay, then build the narrated video (server and web dev server running; needs macOS `say` and ffmpeg):

```bash
# hold = event seq:ms, so each narrated beat gets its own live footage (the values below fit run_mxi99g23bf35xjxn3br0bcct)
node scripts/record-clean.mjs <run id> 1.5 "33:9000,43:22000,186:4000,214:6000,227:4000,228:4000,250:4000,260:13000"
node scripts/build-narrated.mjs Samantha    # voice; writes data/demo/demo-narrated.mp4 and its timeline
```

The narration lives in `data/demo/script.json`: per beat the caption, the spoken line, the footage and the sources for every number. The slides are `data/demo/slides/*.html`.

Ready now, in `data/demo/` (git-ignored):

| File | What it is |
|---|---|
| `demo-narrated.mp4` | **The one to upload.** 4:25, 1600×900, synthetic voice + burned-in captions. Every claim was fact-checked in three independent passes against the event log, the code, RESULTS.md and Archil's docs. |
| `rewind-3d.gif` | 7.5 s clip of the rewind, for the README and the X post. |
| `walkthrough-3d.mp4` | 1:43 without captions, if you prefer to narrate freely. |
| `demo-captioned.mp4` | Older 1:24 cut. Its captions use wording the fact-check corrected ("crashed", "memory and disk copied", "one Archil disk"): don't upload it as is. |

To use your own voice: record yourself reading the "Say" lines in `data/demo/script.json` (field `display` is the short form, `tts` the full line), one file per beat, and swap them in for `data/demo/build/v-*.aiff` in `scripts/build-narrated.mjs`. The video stretches each beat to fit.

## Video script (4:25)

Times are for `demo-narrated.mp4`. The captions are the short form of what is said.

| Time | Footage | Caption |
|---|---|---|
| 0:00 | replay at rewind | One studio's game was broken on purpose. Archil forks and branches rolled its slot back to a frozen moment; it played again 9.7 s later. |
| 0:12 | slide: title | AI City: a game studio built out of forking Archil microVMs. This is a replay of one real run, sped up. |
| 0:20 | slide: arch | The workshop, 4 rival studios, the lab and the arcade are Firecracker microVMs. Builds go to a per-run Archil disk and a long-lived vault disk. |
| 0:38 | replay at start | Archil creates the workshop sandbox in 0.9 s; its egress is then locked to deny-all (a 99 ms call). The Claude agent loop runs on the host. |
| 0:56 | replay at checkpoint | The foundation is published to the run's disk with its SHA-256, then checkpointed: 19 ms of command time (152 ms round trip). |
| 1:09 | replay at forks | The workshop pauses once (1.9 s); Archil forks it 4× in parallel, ~2.8 s each. Each fork starts from its memory and a branch of its disk. |
| 1:33 | replay at forks+ | The workshop is never resumed. It stays paused: a frozen copy of the foundation moment, ready to be forked again. |
| 1:42 | replay at examiner | The Examiner seals 9 hidden tests. A build that fails the public contract gets one repair round, with only those failures. |
| 1:58 | replay at lab | The lab and arcade mount the disk read-only and re-hash every build before use: 11 verified reads this run, 0 mismatches. |
| 2:22 | replay at arcade | The arcade is headless Chromium in its own microVM: it loads every game, checks the canvas, presses keys and captures frames. |
| 2:33 | replay at chaos | A chaos monkey broke Zen's finished build on purpose: main.js throws before drawing. The arcade catches it: 3 browser checks fail. |
| 2:45 | replay at rewind | Rewind: a fresh fork of the paused workshop in 1.6 s; a disk branch from the checkpoint in 110 ms, mounted read-only in 625 ms. |
| 3:02 | replay at hot | Fork and checkpoint branch hand back the same SHA-256 (1ef76738…). Lab and Chromium pass it: playable 9.7 s after the rewind began. |
| 3:21 | replay at winner | Cozy, Neon and Toxic pass every gate and hidden test; a Claude vision critic breaks the tie. Cozy pixel arcade wins, 8/10. |
| 3:35 | replay at warehouse | This run: 8 sandboxes · 112/115 checks (all 3 failures are Zen's broken build) · about 8¢ of sandbox compute at shutdown, model tokens extra. |
| 3:47 | replay at play | Every VM shuts down. The winning build stays on the vault disk under its digest, and it still plays. |
| 3:54 | slide: results | Across 24 runs (6 with Claude, 18 scripted): fork 1.8 s median · checkpoint command 19 ms · branch 104 ms · 173 reads, 0 mismatches · 9/9 rewinds playable. |
| 4:13 | slide: close | Fork a VM. Checkpoint a disk. Branch it, mount it, and check that they agree. Time travel for agents, built on Archil. |

What the fact-check changed, so you can answer questions on it:
- The rewound Zen comes back as the **shared foundation**, not Zen's styled game: the rewind restores the frozen moment before the rivals diverged.
- **9.7 s** is rewind start → Chromium confirms it plays. Archil's fork + branch + mount are about 2.3 s of it; the rest is copying files, the lab and the browser check.
- The winner rule ranks a rewound rival last; the vision critic broke the tie among Cozy (8), Neon (7) and Toxic (6).
- The cost is the reading at shutdown (Archil's usage lags about a minute), sandbox compute only.
- Forks inherit the deny-all egress lock: verified on 2026-12-11 with `scripts/probes/egress.ts`.

## Presenting it live (2 minutes)

1. Open `http://localhost:5173/?replay=run_mxi99g23bf35xjxn3br0bcct&speed=5` full screen. Leave **Director cam** on: it cuts to each beat by itself.
2. Talk through the "Every step" panel on the left as it fills in; it is the same story as the script above.
3. When the winner card appears, click the **Rewind** step (the camera flies there), then the warehouse for the rewind card, then **Play**.
4. For questions, drag to orbit and click any building: the right panel shows that VM's sandbox id, network lock, files and cost.
5. Backup if the network is down: play `demo-narrated.mp4`.

## X post

Attach the 6–8 s rewind clip to the post itself.

> One prompt, 4 rival Claude game studios, each a forked @archildata microVM.
>
> One crashed. Archil forked the paused original again, checked it against a 19 ms disk checkpoint, and it was playable 9 s later.
>
> #ArchilHolidayHack
> <YouTube link>
> <GitHub link>

That's about 273 characters as X counts them (links count as 23), just under the limit. The X composer shows the exact count; drop "Claude" if it is over.

## Submission checklist

- [x] A fresh live run recorded with the new rewind, the captioned demo video and the rewind clip (`data/demo/`)
- [x] Public GitHub repo (https://github.com/ThilakShekharShriyan/ai-city), the hero GIF and YouTube link at the top of the README
- [x] YouTube video, public: https://youtu.be/b6zS4wK88cI
- [ ] X post tagging @archildata with #ArchilHolidayHack: **blocked, the X account @TShriyan14336 is suspended (read-only)**. Post the text below from a working account.
- [ ] Optional: hosted replay gallery ([DEPLOY.md](DEPLOY.md)), with live builds behind an invite code
- [ ] Submitted before **Dec 14, 11:59 pm PT**
