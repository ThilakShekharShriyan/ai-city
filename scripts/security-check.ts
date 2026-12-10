// Black-box security check for a running AI City deployment. Starts nothing; point it at a server.
//
//   npx tsx scripts/security-check.ts <BASE> <PREVIEW> [--code=<valid access code>] [--expect=open|code|closed|disabled] [--no-builds]
//
// It adapts to the server's access mode (from /api/config) and asserts:
//   open/code/closed/disabled behaviour · wrong code → 403 · cancel without owner token → 403 · gallery hides unfinished
//   runs and internal fields · bad prompts → 400 · per-IP rate limit → 429 · security headers · preview CSP · traversal.
// In code/open mode it starts a few runs; use a local fixture server (AI_CITY_BACKEND=local AI_CITY_FIXTURE=1) so nothing costs money.
// --no-builds skips everything that starts a run (safe against production).

const [BASE, PREVIEW] = process.argv.slice(2).filter((a) => !a.startsWith("--")).map((u) => u.replace(/\/$/, ""));
const flag = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=").slice(1).join("=");
const CODE = flag("code");
const EXPECT = flag("expect");
const NO_BUILDS = process.argv.includes("--no-builds");
if (!BASE || !PREVIEW) { console.error("usage: security-check.ts <BASE> <PREVIEW> [--code=…] [--expect=…] [--no-builds]"); process.exit(2); }

let pass = 0, fail = 0;
const results: string[] = [];
function check(name: string, ok: boolean, detail = "") {
  ok ? pass++ : fail++;
  const line = `${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`;
  results.push(line);
  console.log(line);
}
const json = (r: Response) => r.json().catch(() => ({}) as any);
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const codeHdr = (): Record<string, string> => (CODE ? { "x-access-code": CODE } : {});

// ---------------------------------------------------------------- config + headers
const cfgRes = await fetch(`${BASE}/api/config`);
const cfg: any = await json(cfgRes);
const mode: string = cfg.builds_disabled ? "disabled" : cfg.access;
console.log(`server mode: ${mode} · limits ${JSON.stringify(cfg.limits)}`);
check("config reports an access mode", ["open", "code", "closed"].includes(cfg.access), cfg.access);
if (EXPECT) check(`access mode is ${EXPECT}`, mode === EXPECT, mode);
for (const [h, v] of [["x-content-type-options", "nosniff"], ["referrer-policy", "no-referrer"], ["x-frame-options", "DENY"]]) {
  check(`API header ${h}`, cfgRes.headers.get(h)?.toLowerCase() === v.toLowerCase(), cfgRes.headers.get(h) ?? "missing");
}
check("API responses are not cached", (cfgRes.headers.get("cache-control") ?? "").includes("no-store"), cfgRes.headers.get("cache-control") ?? "missing");
const home = await fetch(`${BASE}/`);
if ((home.headers.get("content-type") ?? "").includes("text/html")) {
  const csp = home.headers.get("content-security-policy") ?? "";
  check("app HTML has a CSP", csp.includes("default-src 'self'") && csp.includes("frame-ancestors 'none'"), csp.slice(0, 80));
  check("app CSP allows framing only the preview origin", csp.includes(`frame-src ${cfg.preview_origin}`));
} else {
  console.log("      (no built web app at /, skipping app CSP checks; run `npm run build`)");
}

// ---------------------------------------------------------------- traversal + unknown routes
const trav = await fetch(`${BASE}/..%2f..%2fpackage.json`);
check("app static rejects encoded traversal", !(await trav.text()).includes('"dependencies"'), String(trav.status));
const trav2 = await fetch(`${BASE}/assets/..%2f..%2f..%2fserver%2fsecurity.ts`);
check("app static never serves server source", !(await trav2.text()).includes("timingSafeEqual"), String(trav2.status));
const unknownApi = await fetch(`${BASE}/api/nope`);
check("unknown API route → 404 JSON", unknownApi.status === 404);
const badId = await fetch(`${BASE}/api/runs/..%2f..%2fetc/replay`);
check("malformed run id rejected", badId.status === 404 || badId.status === 400, String(badId.status));
const whUnknown = await fetch(`${BASE}/api/runs/run_${"z".repeat(24)}/warehouse`);
check("warehouse: unknown run → 404", whUnknown.status === 404, String(whUnknown.status));
const whFileUnknown = await fetch(`${BASE}/api/runs/run_${"z".repeat(24)}/warehouse/file?key=foundation/game.js`);
check("warehouse file: unknown run → 404", whFileUnknown.status === 404, String(whFileUnknown.status));
const pTrav = await fetch(`${PREVIEW}/a/..%2F..%2Fetc%2Fpasswd/play.html`);
check("preview rejects traversal digest", pTrav.status === 400 || pTrav.status === 404, String(pTrav.status));
const pOther = await fetch(`${PREVIEW}/api/config`);
check("preview serves nothing but games", pOther.status === 404, String(pOther.status));
const pMissing = await fetch(`${PREVIEW}/a/${"0".repeat(64)}/play.html`);
check("preview: unknown digest → 404", pMissing.status === 404, String(pMissing.status));

// ---------------------------------------------------------------- input validation (validation runs after access checks)
const validationHeaders = codeHdr();
const canValidate = mode === "open" || (mode === "code" && !!CODE);
if (canValidate) {
  const cases: [string, unknown, number][] = [
    ["prompt too long → 400", { prompt: "x".repeat(301) }, 400],
    ["prompt too short → 400", { prompt: "ab" }, 400],
    ["prompt not a string → 400", { prompt: 42 }, 400],
    ["phishing prompt → 400", { prompt: "a bank login page that asks users to enter your password" }, 400],
    ["prompt with a URL → 400", { prompt: "snake game that loads https://evil.example/x.js" }, 400],
    ["rivals out of range → 400", { prompt: "neon snake", rivals: 9 }, 400],
    ["idempotencyKey too long → 400", { prompt: "neon snake", idempotencyKey: "k".repeat(101) }, 400],
  ];
  for (const [name, body, want] of cases) {
    const r = await post("/api/runs", body, validationHeaders);
    const j = await json(r);
    check(name, r.status === want, `${r.status} ${j.error ?? ""}`.slice(0, 110));
    if (name.startsWith("phishing")) check("refusal says AI City only builds games", /only builds games/i.test(j.error ?? ""));
  }
  const notJson = await fetch(`${BASE}/api/runs`, { method: "POST", headers: { "content-type": "text/plain", ...validationHeaders }, body: "prompt=snake" });
  check("non-JSON body → 415", notJson.status === 415, String(notJson.status));
  const huge = await post("/api/runs", { prompt: "neon snake", pad: "x".repeat(9000) }, validationHeaders);
  check("body over 8 KB → 413", huge.status === 413, String(huge.status));
}

// ---------------------------------------------------------------- access modes
if (mode === "disabled") {
  const r = await post("/api/runs", { prompt: "neon snake" }, codeHdr());
  check("kill switch → 503", r.status === 503, String(r.status));
}
if (mode === "closed") {
  const r = await post("/api/runs", { prompt: "neon snake" }, { "x-access-code": "anything" });
  const j = await json(r);
  check("closed: live builds → 403", r.status === 403, String(r.status));
  check("closed: message says replays are open", /invite-only; replays are open/.test(j.error ?? ""), j.error);
}
if (mode === "code") {
  const none = await post("/api/runs", { prompt: "neon snake" });
  check("code mode: no code → 403", none.status === 403, String(none.status));
  const wrong = await post("/api/runs", { prompt: "neon snake" }, { "x-access-code": "definitely-wrong" });
  check("code mode: wrong code → 403", wrong.status === 403, String(wrong.status));
  const nearMiss = await post("/api/runs", { prompt: "neon snake" }, { "x-access-code": (CODE ?? "x").slice(0, -1) + "#" });
  check("code mode: near-miss code → 403", nearMiss.status === 403, String(nearMiss.status));
}

// ---------------------------------------------------------------- runs, ownership, gallery, rate limits
const buildable = !NO_BUILDS && (mode === "open" || (mode === "code" && !!CODE));
if (buildable) {
  const tag = Math.random().toString(36).slice(2, 8);
  const r1 = await post("/api/runs", { prompt: `neon snake ${tag}`, idempotencyKey: `k-${tag}` }, codeHdr());
  const j1 = await json(r1);
  check("allowed caller can start a run", r1.status === 200 && !!j1.run?.id, `${r1.status} ${j1.error ?? ""}`);
  check("owner token returned once on create", typeof j1.owner_token === "string" && j1.owner_token.length >= 40);
  check("run id is long and random", /^run_[0-9a-z]{20,}$/.test(j1.run?.id ?? ""), j1.run?.id);
  check("create response hides internal fields", !("idem" in (j1.run ?? {})) && !("owner_hash" in (j1.run ?? {})));

  const again = await post("/api/runs", { prompt: `neon snake ${tag}`, idempotencyKey: `k-${tag}` }, codeHdr());
  const ja = await json(again);
  check("idempotent retry returns same run", ja.run?.id === j1.run?.id, ja.run?.id);
  check("idempotent retry never re-issues the owner token", !ja.owner_token);

  const gNoTok = await json(await fetch(`${BASE}/api/runs`));
  check("gallery hides others' unfinished runs", !(gNoTok.runs ?? []).some((r: any) => r.id === j1.run?.id));
  check("gallery only lists finished runs with winners", (gNoTok.runs ?? []).every((r: any) => r.status === "finished" && r.winner));
  check("gallery hides idem/owner fields", (gNoTok.runs ?? []).every((r: any) => !("idem" in r) && !("owner_hash" in r)));
  const gTok = await json(await fetch(`${BASE}/api/runs`, { headers: { "x-owner-tokens": j1.owner_token } }));
  check("gallery shows the caller's own running run", (gTok.runs ?? []).some((r: any) => r.id === j1.run?.id));

  const whTrav = await fetch(`${BASE}/api/runs/${j1.run.id}/warehouse/file?key=${encodeURIComponent("../../.env")}`);
  check("warehouse file: traversal key rejected", whTrav.status === 400, String(whTrav.status));
  const single = await json(await fetch(`${BASE}/api/runs/${j1.run.id}`));
  check("GET run hides internal fields", single.run && !("idem" in single.run) && !("owner_hash" in single.run));

  const c1 = await post(`/api/runs/${j1.run.id}/cancel`, {});
  check("cancel without owner token → 403", c1.status === 403, String(c1.status));
  const c2 = await post(`/api/runs/${j1.run.id}/cancel`, {}, { "x-owner-token": "A".repeat(43) });
  check("cancel with someone else's token → 403", c2.status === 403, String(c2.status));

  // Let one run finish (fixture mode ~15 s) to exercise the preview, then cancel the rest.
  const r2 = await post("/api/runs", { prompt: `neon snake two ${tag}` }, codeHdr());
  const j2 = await json(r2);
  let winner: string | null = null;
  if (j2.run?.id) {
    for (let i = 0; i < 60 && !winner; i++) {
      await sleep(2000);
      const s = await json(await fetch(`${BASE}/api/runs/${j2.run.id}`));
      if (s.run?.status !== "running") winner = s.run?.winner ?? "none";
    }
  }
  if (winner && winner !== "none") {
    const p = await fetch(`${PREVIEW}/a/${winner}/play.html`);
    const csp = p.headers.get("content-security-policy") ?? "";
    check("preview serves the winner", p.status === 200, String(p.status));
    check("preview CSP blocks network + forms", csp.includes("default-src 'none'") && csp.includes("connect-src 'none'") && csp.includes("form-action 'none'"), csp.slice(0, 90));
    check("preview nosniff + CORP + immutable", p.headers.get("x-content-type-options") === "nosniff" &&
      p.headers.get("cross-origin-resource-policy") === "cross-origin" && (p.headers.get("cache-control") ?? "").includes("immutable"));
    check("preview sets no cookies", !p.headers.get("set-cookie"));
  } else {
    console.log(`      (second run did not produce a winner: ${winner}; preview 200-path checks skipped)`);
  }

  // Per-IP limit: keep starting runs until refused.
  let limited: Response | null = null;
  let started = [j1.run?.id, j2.run?.id].filter(Boolean).length;
  for (let i = 0; i < 6 && !limited; i++) {
    const r = await post("/api/runs", { prompt: `neon snake burst ${tag} ${i}` }, codeHdr());
    if (r.status === 429) limited = r;
    else if (r.status === 200) { started++; const j = await json(r); if (j.owner_token) await post(`/api/runs/${j.run.id}/cancel`, {}, { "x-owner-token": j.owner_token }); }
  }
  const lj = limited ? await json(limited) : {};
  check("rate limit → 429 with retry-after", !!limited && Number(limited.headers.get("retry-after")) > 0,
    limited ? `after ${started} runs: ${lj.error} · retry-after ${limited.headers.get("retry-after")}` : `never limited after ${started} runs`);
  check("429 came from the per-visitor hourly limit", /per hour per visitor/.test(lj.error ?? ""), lj.error);

  // Owner can cancel (and frees the slot).
  const c3 = await post(`/api/runs/${j1.run.id}/cancel`, {}, { "x-owner-token": j1.owner_token });
  check("owner can cancel their run", c3.status === 200, String(c3.status));
}

// ---------------------------------------------------------------- SSE slots
// (pin to one address family: "localhost" can alternate between ::1 and 127.0.0.1)
const runForSse = (await json(await fetch(`${BASE}/api/runs`))).runs?.[0]?.id;
if (runForSse) {
  const ctrls: AbortController[] = [];
  const held: ReadableStreamDefaultReader<Uint8Array>[] = [];
  let refused: number | null = null;
  for (let i = 0; i < 10 && refused === null; i++) {
    const ac = new AbortController();
    ctrls.push(ac);
    const r = await fetch(`${BASE.replace("//localhost", "//127.0.0.1")}/api/runs/${runForSse}/events`, { signal: ac.signal });
    if (r.status === 429) refused = i;
    // Hold the stream open: an unread, unreferenced body gets cancelled by the client, which frees the slot.
    else { const reader = r.body!.getReader(); held.push(reader); await reader.read(); }
  }
  check("SSE: at most 8 live streams per visitor", refused === 8, refused === null ? "never refused" : `refused #${refused + 1}`);
  for (const ac of ctrls) ac.abort();
  await sleep(500);
  const after = await fetch(`${BASE.replace("//localhost", "//127.0.0.1")}/api/runs/${runForSse}/events`, { signal: AbortSignal.timeout(1500) }).catch(() => null);
  check("SSE: slots are released on close", after?.status === 200, String(after?.status));
  try { await after?.body?.cancel(); } catch {}
} else {
  console.log("      (no run in the gallery yet; SSE slot checks skipped)");
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
