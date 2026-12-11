# Security

AI City is built to be hosted publicly. Live builds spend real money and run code written by an AI, so the server fails closed. The deployment steps and a launch checklist are in [DEPLOY.md](DEPLOY.md).

## Who can build, and how much

- **Access.**
  - Live builds need an invite code (`AI_CITY_ACCESS_CODES`, compared in constant time).
  - With `AI_CITY_PUBLIC=1` and no codes, live builds are closed and replays stay open.
  - `AI_CITY_BUILDS_DISABLED=1` is a kill switch.
  - A public server without the Archil backend refuses live builds, so agent commands never run on the host.
- **Spend.**
  - A concurrency cap, a rolling daily budget and a per-visitor hourly limit (IPv6 grouped by /64). All three return 429 with `Retry-After`.
  - Each run has a hard deadline (`AI_CITY_RUN_DEADLINE_MIN`, default 40). At the deadline it is cancelled and every machine is retired.
  - A run that can't start is marked failed, so it never holds a slot.
- **Ownership.**
  - Each run gets an owner token, returned once. Only its SHA-256 is stored.
  - Cancelling requires the token.
- **Privacy.**
  - The public run list shows only finished runs with a winner, and internal fields never leave the server.
  - Run ids carry about 82 random bits.
- **Input.**
  - Requests must be JSON, with an 8 KB body cap.
  - Prompts are 3–300 characters, with control and bidi characters stripped.
  - A best-effort filter refuses prompts that ask for links, logins, payments or personal data.
- **Archil calls.** Unknown run ids and digests are rejected before they reach the Archil API. Warehouse listings are cached.
- **Visitor identity.** Behind Fly's proxy, the visitor key comes from `Fly-Client-IP`, which the client can't forge.

## The machines

- **Model keys stay on the host.** Sandboxes only receive files and commands. The only credential that enters a sandbox is a per-run warehouse mount token, and it is revoked when the run ends.
- **Network (fails closed).**
  - The workshop is locked to *deny all egress* as soon as it boots. Every rival inherits the lock through the fork.
  - The lab is locked to Archil's disk endpoints only, as soon as it boots.
  - The arcade gets the same lock right after it installs Playwright.
  - If a lock can't be applied, the run stops.
- **Read-only.** The lab and arcade mount the warehouse read-only, and the arcade mounts rewind branches read-only too. Builders never mount it.
- **Lifetime.** Sandboxes are labelled per run, have a 1-hour TTL with `onTimeout: delete`, and are swept on startup. Warehouse disks are deleted after 24 hours.

## Hidden tests

The Examiner's tests decide the winner, so builders must not be able to read them, and a game must not be able to fake its own score.

1. **Placement.** Hidden tests live only in the lab VM, outside the bundle directory and never on the warehouse disk. Builders run in other VMs.
2. **Permission model.** The test runner imports the untrusted `game.js`, so it runs as `node --permission --frozen-intrinsics`:
   - it can read only the checks and the bundle under test;
   - it can't spawn processes or workers, and can't write files;
   - built-ins (`Object`, `String.prototype`, `JSON`, `Promise`, …) are frozen, so the game can't patch them to spy on the runner.
3. **Compile first.** The hidden suites arrive over stdin from a separate, unrestricted packer. They are compiled (strict mode, no file path or URL) **before** the game is imported. After that, no suite source is held in memory.
4. **Unforgeable output.** Every result line carries a per-run random nonce and is written through a captured `fs.writeSync`. Lines the game prints itself are ignored, and so is a run that ends without a nonce-tagged summary. Tests use a private copy of `assert`, taken before the game loads.
5. **Sealed feedback.** Builders only see failures of the *public* contract. Hidden failures are reported as a count, never by name or message.

`npm run check:lab` runs the runner, exactly as the lab starts it, against a deliberately malicious game. The game tries to read the suites, spawn a shell, patch built-ins, stub `assert`, find the tests in a stack trace, and print fake results. Every attempt either fails or is ignored.

This runs in one process, so it is defense in depth, not a hard boundary. The outer boundary is the lab microVM itself: it has no internet and is destroyed after the run.

## Games

- **Separate origin.** Generated games are served from a separate origin, which in production must be a separate domain. Its CSP is:
  - `default-src 'none'`, `connect-src 'none'`, `form-action 'none'`;
  - `sandbox allow-scripts`, so even when opened top-level a game runs with an opaque origin.
- **Sandboxed frame.** In the app, games run in an `<iframe sandbox="allow-scripts">`. The app has its own CSP with `frame-ancestors 'none'`.
- **Only known games.** The preview only serves digests this server produced.
- **Share link.** Archil serves shared pages with scripts disabled, so the share link is the winner's *source*, not a playable copy.

## Local mode

`AI_CITY_BACKEND=local` runs the "machines" as folders on your computer. It is for development only, and it is **not a security boundary**:
- The server listens on 127.0.0.1 unless `AI_CITY_HOST` is set.
- Child processes get a minimal environment with no API keys.
- Deployments refuse live builds without the Archil backend.

## Verified

`scripts/security-check.ts` asserts the HTTP-level protections against a running server, in open, invite-code, closed and kill-switch modes. Run it against a deployment with `--no-builds`. `npm run preflight` includes it.
