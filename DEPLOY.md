# Deploying AI City

AI City has two parts:

- **The server** (`server/index.ts`). It hosts the API, the live event stream, the orchestrator and the built city UI on port 8787. It also hosts the game preview origin on port 8788.
- **The machines.** Each building is an Archil sandbox (a Firecracker microVM). The server only drives them through the Archil API, so the server image needs no Chromium and runs no generated code.

## Where to host the server

**Use a long-running container host:** Fly.io, Railway or Render. One small machine is enough: about 1 vCPU and 512 MB, because the heavy work runs on Archil.

**Vercel serverless (or any function platform) doesn't fit the server:**

- **Runs are long background jobs.** A run lasts 4–6 minutes and keeps going after the HTTP request that started it returns. Functions time out, and their work is frozen once the response is sent.
- **The live city is a Server-Sent Events stream** that stays open for the whole run. Functions cap response duration.
- **Run history is SQLite on local disk** (`data/ai-city.db`). Function file systems are ephemeral and not shared between instances. The event log is also mirrored to the Archil disk, but SQLite is what serves replays and resumable streams.
- **Spend limits live in one process.** The per-visitor limits and live-stream slots are in memory, so they assume a single process.

### Optional: frontend on Vercel

You can serve the static UI (`web/dist`) from Vercel and send API calls to the server:

```json
// vercel.json (build command: npx vite build, output: web/dist)
{ "rewrites": [ { "source": "/api/(.*)", "destination": "https://api.your-city.example/api/$1" } ] }
```

Then set `AI_CITY_APP_ORIGIN=https://your-city.vercel.app` on the server, so only your UI may frame the preview. Copy the server's CSP into `vercel.json` `headers`; it's in `server/security.ts` → `appCsp`.

### Fly.io example

```bash
fly launch --no-deploy                     # uses the Dockerfile
fly volumes create aicity_data --size 1    # SQLite lives here
# fly.toml: [mounts] source="aicity_data" destination="/app/data"
#           two services: internal_port 8787 (app domain) and 8788 (preview domain)
fly secrets set ARCHIL_API_KEY=... ARCHIL_REGION=aws-us-east-1 ANTHROPIC_API_KEY=... \
  AI_CITY_ACCESS_CODES=... AI_CITY_PUBLIC=1 AI_CITY_TRUST_PROXY=1 \
  PREVIEW_ORIGIN=https://play.your-city-games.example AI_CITY_APP_ORIGIN=https://your-city.example
fly deploy
```

Run exactly **one** instance. SQLite and the in-memory limits assume a single process.

## The preview origin must be a different site

Generated games are untrusted HTML and JavaScript. They are served from the preview origin with a strict CSP (`default-src 'none'`, `connect-src 'none'`, `form-action 'none'`) and rendered in `<iframe sandbox="allow-scripts">`.

In production, serve port 8788 from a **different registrable domain**, e.g. `your-city.example` for the app and `your-city-games.example` for the games. A subdomain of the app (`play.your-city.example`) is *same-site*: it shares cookie scope and SameSite treatment with the app. A separate domain keeps a malicious game fully isolated. Set `PREVIEW_ORIGIN` to that URL, because the app's CSP only allows framing that exact origin.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `ARCHIL_API_KEY`, `ARCHIL_REGION` | — | Archil account and region (`aws-us-east-1`). **Required for public live builds.** Without them a public server refuses live builds, because a local backend would run agent commands on the server itself |
| `ANTHROPIC_API_KEY` | — | Claude agents (builder, examiner, critic) |
| `AI_CITY_PUBLIC` | unset | `1` = internet-facing. With no access codes, live builds are closed and replays stay open. Also turns on HSTS |
| `AI_CITY_ACCESS_CODES` | unset | Comma-separated invite codes. When set, live builds need header `x-access-code` (the UI shows a code field). Compared in constant time |
| `AI_CITY_BUILDS_DISABLED` | unset | `1` = kill switch: live builds return 503 and replays keep working. Restart the server to apply |
| `AI_CITY_MAX_CONCURRENT` | `2` | Live runs at the same time |
| `AI_CITY_MAX_RUNS_PER_DAY` | `25` | Live runs per rolling 24 h, counted from the database (survives restarts) |
| `AI_CITY_MAX_RUNS_PER_IP_HOUR` | `3` | Per-visitor hourly limit (in memory; IPv6 is grouped by /64) |
| `AI_CITY_TRUST_PROXY` | unset | `1` = take the client IP from `X-Forwarded-For`. Set it **only** behind a proxy that overwrites that header (Fly, Railway, Render do); otherwise visitors could spoof it to dodge the limits |
| `PORT`, `PREVIEW_PORT` | `8787`, `8788` | Listen ports |
| `PREVIEW_ORIGIN` | `http://localhost:8788` | Public URL of the preview origin (goes into the app CSP and the Play iframe) |
| `AI_CITY_APP_ORIGIN` | unset | The app's public URL; restricts who may frame the preview (`frame-ancestors`). Unset = any site |
| `RIVALS` | `4` | Default number of rivals per run |
| `AI_CITY_MODEL` | `claude-opus-5-5` | Model for the agents |

### Recommended limits for a public demo

`AI_CITY_MAX_CONCURRENT=2`, `AI_CITY_MAX_RUNS_PER_DAY=25`, `AI_CITY_MAX_RUNS_PER_IP_HOUR=3`.

A 4-rival run costs about **$0.08** of Archil compute plus Claude tokens for about 6 agent sessions. With these limits the daily worst case is bounded at 25 runs. Check your Claude Console usage after the first few runs, and set `AI_CITY_MAX_RUNS_PER_DAY` from the measured cost per run.

## What the server enforces

- **Live builds:** open in local dev, invite codes when `AI_CITY_ACCESS_CODES` is set, closed when only `AI_CITY_PUBLIC=1` is set, and a kill switch.
- **Spend limits:** concurrency cap, rolling daily budget and per-visitor hourly limit. Each refusal is a 429 with `Retry-After`.
- **Ownership:**
  - each run gets a random owner token, returned once; only its SHA-256 is stored;
  - cancelling requires it;
  - a retried request never re-issues it;
  - idempotency keys are namespaced per visitor.
- **Privacy:**
  - the run list shows only finished runs with a winner, plus the caller's own runs (proved by owner tokens);
  - internal fields (idempotency key, owner hash) never leave the server;
  - run ids carry about 82 random bits.
- **Input:**
  - JSON only, 8 KB body cap;
  - prompts are 3–300 characters with control and bidi characters stripped;
  - prompts with links, logins, payments or personal data are refused ("AI City only builds games").
- **Streams:** at most 8 live streams per visitor and 200 in total, released on disconnect.
- **Headers:**
  - `nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, a `Permissions-Policy`, `no-store` on API responses, and HSTS in public mode;
  - the app CSP (`script-src 'self'`, `frame-src <preview>`, `frame-ancestors 'none'`);
  - the preview CSP blocks network access, forms and plugins, and preview files are immutable and content-addressed.
- **Machines:** sandboxes have a 1-hour TTL with `onTimeout: delete`, are labelled per run, and are swept on startup. Model keys never enter a sandbox.

## Pre-launch checklist

1. **Rotate keys** used during development. Create a fresh Archil API key and Anthropic key for production and set them as host secrets, never in the image. The `.dockerignore` excludes `.env`.
2. **Set invite codes** (`AI_CITY_ACCESS_CODES`), long and random (`openssl rand -base64 18`). Give judges one code each, so you can revoke a single code.
3. **Cap spend in three places:**
   - the server limits above;
   - an Anthropic **spend limit** for the key's workspace in the Claude Console (Settings → Limits);
   - **Archil** billing alerts or budget for the account.
4. **Separate preview domain**, with `PREVIEW_ORIGIN` and `AI_CITY_APP_ORIGIN` set.
5. Set `AI_CITY_PUBLIC=1` and `AI_CITY_TRUST_PROXY=1` (behind the platform proxy), and keep a **single instance** with a persistent volume at `/app/data`.
6. Run the black-box check against the deployment. Add `--no-builds` to skip starting paid runs, or give it a code with a tight daily limit:
   ```bash
   npx tsx scripts/security-check.ts https://your-city.example https://your-city-games.example --no-builds --expect=code
   ```
7. **Rehearse the kill switch.** Set `AI_CITY_BUILDS_DISABLED=1`, redeploy, and confirm that replays still work and builds return 503.
8. After launch, watch Archil for leftover sandboxes (`app=ai-city` label) and the Claude Console for token spend for the first hour.
