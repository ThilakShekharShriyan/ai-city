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

1. Record a **fresh live run with the new rewind**: "2048 but the tiles are planets", 4 rivals, chaos monkey on **break Zen**. It takes about 5 minutes and costs about 8¢ of compute plus model tokens.
2. Close other tabs, set the browser to 1600×900, and open `http://localhost:5173/?replay=<that run id>&speed=5`.
3. Record that replay. It takes about 2 minutes, with a scripted walkthrough like `data/demo/walkthrough-3d.mp4` (a short rewind clip is at `data/demo/rewind-3d.gif`).
4. Also record a 6–8 s clip of just the rewind (Zen goes red, ⏪, the stat pops). It's the GIF for the README and X.

## Video (target 2:00): lead with the rewind

| Time | On screen | Say |
|---|---|---|
| 0:00 | **Cold open**: Zen goes dark, then ⏪, then *rewind → playable 9 s* pops | "This AI game studio just crashed. Archil brought it back in nine seconds. Here's how." |
| 0:05 | Title + 2 s of the finished game being played | "AI City: a game studio built out of forking Archil microVMs. This is a replay of a real run." |
| 0:12 | Type the prompt; the Workshop boots, the Warehouse silo appears | "One prompt. A Claude agent builds a foundation in an Archil VM. Every build goes onto this Archil disk." |
| 0:25 | *disk checkpoint 19 ms* stat | "The foundation is checkpointed: nineteen milliseconds." |
| 0:32 | Four rivals spring out of the workshop | "Then Archil forks the whole VM, memory and disk, into four rival studios, in parallel. The workshop stays paused: a perfect snapshot of that moment." |
| 0:48 | Parcels fly to the lab and arcade | "A sealed lab and a real Chromium arcade mount the disk read-only, re-hash every build, run hidden tests and play every game." |
| 1:02 | **Why Archil**: three cards | "Fork a VM. Checkpoint a disk in milliseconds. Branch and mount it in a running VM in under a second. That's what makes the next part possible." |
| 1:12 | Zen breaks (chaos monkey), ⏪ | "I broke Zen on purpose. The city forks the paused workshop again: a fresh VM at the foundation moment. It also branches the disk from the checkpoint. Two independent snapshots, compute and storage, have to agree byte for byte." |
| 1:30 | Warehouse panel → rewind card | "Fork about a second, branch 100 ms, mount 600 ms, and playable in Chromium in about nine seconds. Seven of seven rewinds came back." |
| 1:42 | Winner card, **Play**, play a few moves | "Every game was played by a real browser in a microVM. This one won." |
| 1:52 | Stats row, then the GitHub URL | "Eight VMs, two disks, about eight cents of Archil compute, then every machine shuts down. It's open source." |

Rules:
- Say "this run" when you read a number off the screen, and "median" for RESULTS.md numbers.
- Say "compute" with the cost: model tokens are extra.
- Don't scroll the file browser for long. Two seconds at most, or skip it.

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

- [ ] A fresh live run recorded with the new rewind, plus the rewind clip
- [ ] Public GitHub repo; the hero GIF and YouTube link added at the top of the README (replace the `TODO` comment)
- [ ] YouTube video, public or unlisted
- [ ] X post tagging @archildata with #ArchilHolidayHack, with the clip attached
- [ ] Optional: hosted replay gallery ([DEPLOY.md](DEPLOY.md)), with live builds behind an invite code
- [ ] Submitted before **Dec 14, 11:59 pm PT**
