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
2. Record the captioned demo from its replay (both the server and the web dev server must be running):

```bash
node scripts/record-demo.mjs <run id> cold    # the rewind, for the cold open
node scripts/record-demo.mjs <run id> main    # the full story, with captions
```

3. Stitch them. The times come from `data/demo/take/cold/marks.json`: start about 2.5 s before `fork`, stop just before the winner card.

```bash
cd data/demo
ffmpeg -y -i take/cold/*.webm -ss 45.0 -t 5.4 -c:v libx264 -crf 19 -pix_fmt yuv420p -r 25 -an take/a.mp4
ffmpeg -y -i take/main/*.webm -ss 0.7 -c:v libx264 -crf 19 -pix_fmt yuv420p -r 25 -an take/b.mp4
printf "file 'a.mp4'\nfile 'b.mp4'\n" > take/list.txt
ffmpeg -y -f concat -safe 0 -i take/list.txt -c copy -movflags +faststart demo-captioned.mp4
```

Ready now, in `data/demo/` (git-ignored):

| File | What it is |
|---|---|
| `demo-captioned.mp4` | 1:24, 1600×900, captions burned in, no audio. Upload as is, or record your voice over it. |
| `rewind-3d.gif` | 7.5 s clip of the rewind, for the README and the X post. |
| `walkthrough-3d.mp4` | 1:43 without captions, if you prefer to narrate freely. |

## Video script (1:24): the captions are the narration

Read each line as it appears on screen. Times are for `demo-captioned.mp4`.

| Time | On screen | Caption / say |
|---|---|---|
| 0:00 | **Cold open**: beam from the frozen workshop, rings collapse on Zen's slot, *rewind → playable 9.7 s* pops | "This AI game studio just crashed. Archil brought it back in 9.7 seconds. Here's how." |
| 0:05 | Replay starts; workshop, lab, arcade and the disk rise | "One prompt. A Claude agent builds the foundation inside an Archil microVM." |
| 0:14 | Light column on the disk, *disk checkpoint 19 ms* | "The foundation is checkpointed on the Archil disk in 19 ms." |
| 0:18 | Four rivals fly out of the workshop; frozen-time dome | "Then Archil forks the whole VM, memory and disk, into four rival studios. The workshop stays paused." |
| 0:26 | Rivals throw sparks | "Each rival is a live fork: the same agent conversation, continued in its own style." |
| 0:29 | Builds fly to the disk, then the lab | "A sealed lab mounts the disk read-only, re-hashes every build and runs hidden tests." |
| 0:49 | Arcade closeup | "A real Chromium arcade plays every game. One rival, Zen, was broken on purpose." |
| 0:52 | The rewind | "Archil forks the paused workshop again: a fresh VM at the foundation moment." |
| 0:54 | *rewind → playable* stat | "Its files match the disk checkpoint byte for byte. Playable again in 9.7 seconds." |
| 0:56 | Winner spotlight and fireworks | "Every game was played by a real browser in a microVM. Cozy pixel arcade wins." |
| 1:02 | Warehouse panel → rewind card | "This run: fork 1.6 s, branch 110 ms, mount 625 ms. Compute and storage snapshots agree." |
| 1:10 | **Play**: a few moves of Planet 2048 | (no caption) "The winner stays playable after every VM shuts down." |
| 1:17 | Overview of the finished city | "8 microVMs, one Archil disk, 8 cents of compute. Then every machine shuts down. It's open source." |

If you narrate, add one "why Archil" sentence over 0:26–0:49, where the screen is busy but the captions are sparse: "Fork a VM, checkpoint a disk in milliseconds, branch it and mount it in a running VM in under a second. That's what makes the rewind possible."

Rules:
- Say "this run" when you read a number off the screen, and "median" for RESULTS.md numbers.
- Say "compute" with the cost: model tokens are extra.
- The captions quote this one run. If you record a different run, edit the numbers in `scripts/record-demo.mjs`.

## Presenting it live (2 minutes)

1. Open `http://localhost:5173/?replay=run_mxi99g23bf35xjxn3br0bcct&speed=5` full screen. Leave **Director cam** on: it cuts to each beat by itself.
2. Talk through the "Every step" panel on the left as it fills in; it is the same story as the script above.
3. When the winner card appears, click the **Rewind** step (the camera flies there), then the warehouse for the rewind card, then **Play**.
4. For questions, drag to orbit and click any building: the right panel shows that VM's sandbox id, network lock, files and cost.
5. Backup if the network is down: play `demo-captioned.mp4`.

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
- [ ] Public GitHub repo; the hero GIF and YouTube link added at the top of the README (replace the `TODO` comment)
- [ ] YouTube video, public or unlisted
- [ ] X post tagging @archildata with #ArchilHolidayHack, with the clip attached
- [ ] Optional: hosted replay gallery ([DEPLOY.md](DEPLOY.md)), with live builds behind an invite code
- [ ] Submitted before **Dec 14, 11:59 pm PT**
