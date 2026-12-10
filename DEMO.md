# Demo kit

Everything needed to record the video, post on X and rehearse.

## Before you record (Day 4 rehearsal)

```bash
npm run server   # terminal 1
npm run web      # terminal 2
npm run preflight   # terminal 3: typecheck, harness, security check, warehouse spike,
                    # a chaos city on Archil, and no sandboxes left. Stops at the first failure.
```

If the preflight passes, the live demo works. Then:

1. Close other tabs and set the browser to 1600×900 (or full-screen 1080p).
2. Open http://localhost:5173.
3. Pick a prompt that produces a colourful game in under 5 minutes: "2048 but the tiles are planets" or "flappy bird in a thunderstorm".
4. Have a finished run ready as a backup: `http://localhost:5173/?replay=<run id>&speed=5` plays any run back at 5× speed.

## Video (target 2:30)

Two options:

- **A. Live.** Press **Build game** with chaos monkey set to **break Zen**, and narrate while it runs (about 5 min). Cut the waiting in editing.
- **B. Replay.** Record `?replay=<run id>&speed=5` (about 1 min 50 s), as in `data/demo/walkthrough.mp4`, and narrate over it.

B is safer and tighter. Mention once that it is a replay of a real run.

| Time | On screen | Say |
|---|---|---|
| 0:00 | Empty city, type the prompt | "AI City builds any game you ask for. Every building here is a Firecracker microVM on Archil, and the silo in the middle is an Archil disk." |
| 0:10 | Workshop boots; Warehouse, Lab and Arcade appear | "A Claude agent in the workshop writes the design and a plain working foundation. The lab and the arcade mount the warehouse disk **read-only**." |
| 0:25 | Foundation published; *disk checkpoint 21 ms* stat appears | "The foundation goes onto the warehouse disk, and Archil checkpoints it in about 20 milliseconds." |
| 0:35 | Four rivals spring out of the workshop | "Then the workshop **forks itself while it's running**: memory, disk and the agent's whole conversation. Four rival studios, each about 1.7 seconds, in parallel." |
| 0:50 | Lab lamps light up; Examiner seals tests | "Meanwhile an examiner writes hidden tests. The builders never see them. They aren't on the disk, and the lab runs game code in a permission sandbox that can't read them." |
| 1:05 | Parcels fly to the warehouse, then to the lab | "Every build is published to the disk under its SHA-256. The lab re-hashes what it reads through the mount before it tests anything, so nothing is taken on trust." |
| 1:20 | Zen turns red, then ⏪ | "I switched on the chaos monkey, which deleted Zen's renderer. Watch: Archil **branches the disk from the checkpoint** in about 100 ms, the arcade mounts the branch, verifies the digest and plays it again." |
| 1:35 | Click the Warehouse, show the rewind card | "Recovery has three parts: branch 135 ms, mount 703 ms, back to playable in Chromium in 6.3 seconds. Measured over 8 rewinds, 8 came back playable." |
| 1:50 | Scroll to the file browser, click `main.js` | "These are the real files on the Archil disk, read live, with their hashes." |
| 2:00 | Winner card, press **Play**, play a few moves | "Headless Chromium inside a microVM played every game; Cozy won. The winner is published to an Archil disk with a share link." |
| 2:15 | Stats row | "Seven microVMs, two disks, one checkpoint, one rewind, 117 of 120 checks, eight cents of compute. Then every machine shuts down." |
| 2:25 | GitHub URL | "It's open source. Link below." |

Numbers: use the ones from the run you record (they appear on screen). For aggregates, use [RESULTS.md](RESULTS.md).

## X post

> I built AI City for #ArchilHolidayHack 🏙️
>
> Ask for any game → a Claude agent builds it in a Firecracker microVM on @archildata, forks itself *while running* into 4 rival studios, and hidden tests plus a real Chromium pick the winner.
>
> When a rival breaks, the city rewinds it from a disk checkpoint: branch ~100 ms, playable again in ~6 s.
>
> 🎥 <YouTube link>
> 💻 <GitHub link>

(Under 280 characters without the links? Check before posting; trim the rewind line if needed.)

## Submission checklist

- [ ] Public GitHub repo with this README
- [ ] YouTube video, public or unlisted; link added to the top of the README (replace the `TODO` comment)
- [ ] X post tagging @archildata with #ArchilHolidayHack
- [ ] Optional: hosted replay gallery (see [DEPLOY.md](DEPLOY.md)); live builds behind an invite code
- [ ] Submitted before **Dec 14, 11:59 pm PT**
