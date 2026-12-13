import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { City, type CamCommand, type CamView } from "./city/City";
import { Inspector } from "./Inspector";
import { Timeline } from "./Timeline";
import { initialState, reduce, type CityEvent, type CityState } from "./state";
import { feedOf, stepsOf } from "./steps";

interface Config {
  backend: string; vault: string; live: boolean; model: string; preview_origin: string; rivals: number;
  access?: "open" | "code" | "closed"; builds_disabled?: boolean;
  limits?: { max_concurrent: number; max_runs_per_day: number; per_ip_per_hour: number; prompt_max: number };
}
interface RunRow { id: string; prompt: string; status: string; created_at: number; winner: string | null }

type Action = { type: "event"; e: CityEvent } | { type: "reset" };
const reducer = (s: CityState, a: Action) => (a.type === "reset" ? initialState() : reduce(s, a.e));

// Owner tokens prove "I started this run" (needed to cancel it, and to see it in the list before it finishes).
// They live only in this browser; the server stores a hash.
const TOKENS_KEY = "ai-city:owner-tokens";
const CODE_KEY = "ai-city:access-code";
const loadTokens = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(TOKENS_KEY) ?? "{}"); } catch { return {}; } };
const saveToken = (runId: string, token: string) => {
  const all = { ...loadTokens(), [runId]: token };
  const recent = Object.entries(all).slice(-20); // the server reads at most 20
  localStorage.setItem(TOKENS_KEY, JSON.stringify(Object.fromEntries(recent)));
};
const ownerHeaders = (): Record<string, string> => {
  const t = Object.values(loadTokens());
  return t.length ? { "x-owner-tokens": t.join(",") } : {};
};

const IDEAS = ["neon snake", "a breakout where the bricks fight back", "2048 but the tiles are planets", "flappy bird in a thunderstorm", "asteroids with a gravity well"];

export function App() {
  const [state, dispatch] = useReducer(reducer, undefined, initialState);
  const [config, setConfig] = useState<Config | null>(null);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [prompt, setPrompt] = useState(IDEAS[1]);
  const [chaos, setChaos] = useState("");
  const [selected, setSelected] = useState<string | undefined>();
  const [mode, setMode] = useState<"live" | "replay">("live");
  const [playing, setPlaying] = useState(false);
  const [accessCode, setAccessCode] = useState(() => localStorage.getItem(CODE_KEY) ?? "");
  const [buildError, setBuildError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [auto, setAuto] = useState(true);
  const [command, setCommand] = useState<CamCommand | null>(null);
  const [panel, setPanel] = useState(() => window.innerWidth > 900);
  const [stepsOpen, setStepsOpen] = useState(() => window.innerWidth > 700);
  const view = (v: CamView) => { setCommand((c) => ({ view: v, n: (c?.n ?? 0) + 1 })); if (v === "orbit") setAuto(true); };
  const [vw, setVw] = useState(() => window.innerWidth);
  useEffect(() => { const f = () => setVw(window.innerWidth); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);
  const select = useCallback((k?: string) => { setSelected(k); if (k) setPanel(true); }, []);
  const source = useRef<EventSource | null>(null);
  const replayTimer = useRef<number | null>(null);

  const refreshRuns = useCallback(() => fetch("/api/runs", { headers: ownerHeaders() }).then((r) => r.json()).then((j) => setRuns(j.runs ?? [])).catch(() => {}), []);
  useEffect(() => {
    fetch("/api/config").then((r) => r.json()).then(setConfig).catch(() => setConfig(null));
    refreshRuns();
  }, [refreshRuns]);

  const stopAll = () => {
    source.current?.close();
    source.current = null;
    if (replayTimer.current) clearTimeout(replayTimer.current);
    replayTimer.current = null;
  };

  const follow = useCallback((runId: string) => {
    stopAll();
    dispatch({ type: "reset" });
    setMode("live");
    setSelected(undefined);
    history.replaceState(null, "", `?run=${runId}`);
    const es = new EventSource(`/api/runs/${runId}/events`);
    es.addEventListener("city", (m) => {
      const e = JSON.parse((m as MessageEvent).data) as CityEvent;
      dispatch({ type: "event", e });
      // A finished run sends nothing more live: free this visitor's stream slot (the server allows 8).
      if (["run.finished", "run.failed", "run.cancelled"].includes(e.type)) { es.close(); refreshRuns(); }
    });
    source.current = es;
  }, [refreshRuns]);

  const replay = useCallback(async (runId: string, speed = 3, fromVault = false) => {
    stopAll();
    dispatch({ type: "reset" });
    setMode("replay");
    setSelected(undefined);
    const keep = new URLSearchParams(location.search).get("hold");
    history.replaceState(null, "", `?replay=${runId}${keep ? `&hold=${encodeURIComponent(keep)}` : ""}`);
    const j = await fetch(`/api/runs/${runId}/replay${fromVault ? "?source=vault" : ""}`).then((r) => r.json());
    const events: CityEvent[] = j.events ?? [];
    // show what this run actually was: its prompt, and the chaos switch if it was on
    const created = events.find((e) => e.type === "run.created")?.payload as any;
    if (created?.prompt) setPrompt(created.prompt);
    const chaosEv = events.find((e) => e.type === "chaos.injected")?.payload as any;
    setChaos(chaosEv?.rival ? String(chaosEv.rival).split("-")[1] ?? "" : "");
    // ?hold=33:8000,43:20000 lingers after those events (by seq), for recording narrated demos.
    const hold = new Map((new URLSearchParams(location.search).get("hold") ?? "").split(",").filter(Boolean)
      .map((h) => h.split(":").map(Number) as [number, number]).filter(([q, ms]) => q >= 0 && ms > 0 && ms <= 60000));
    let i = 0;
    const tick = () => {
      if (i >= events.length) return;
      const e = events[i++];
      dispatch({ type: "event", e });
      const next = events[i];
      if (!next) return;
      const gap = Math.min(2500, Math.max(0, (next.elapsed_ms - e.elapsed_ms) / speed)) + (hold.get(e.seq) ?? 0);
      replayTimer.current = window.setTimeout(tick, gap);
    };
    tick();
  }, []);

  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (q.get("run")) follow(q.get("run")!);
    else if (q.get("replay")) replay(q.get("replay")!, Math.min(20, Math.max(0.5, Number(q.get("speed")) || 3)), q.get("source") === "vault");
    return stopAll;
  }, [follow, replay]);

  const build = async () => {
    setBuildError(null);
    setSubmitting(true);
    try {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (config?.access === "code") {
        localStorage.setItem(CODE_KEY, accessCode.trim());
        headers["x-access-code"] = accessCode.trim();
      }
      const r = await fetch("/api/runs", {
        method: "POST", headers,
        body: JSON.stringify({ prompt, idempotencyKey: `${prompt}:${chaos}:${Math.floor(Date.now() / 3000)}`, ...(chaos ? { chaos } : {}) }),
      });
      const res = await r.json().catch(() => ({}));
      if (!r.ok || !res.run) {
        const wait = r.headers.get("retry-after");
        setBuildError(`${res.error ?? `request failed (${r.status})`}${r.status === 429 && wait ? ` · retry in ~${Math.ceil(Number(wait) / 60)} min` : ""}`);
        return;
      }
      if (res.owner_token) saveToken(res.run.id, res.owner_token);
      follow(res.run.id);
      refreshRuns();
    } catch {
      setBuildError("could not reach the server");
    } finally {
      setSubmitting(false);
    }
  };
  const ownToken = state.runId ? loadTokens()[state.runId] : undefined;
  const cancel = () => state.runId && fetch(`/api/runs/${state.runId}/cancel`, {
    method: "POST", headers: ownToken ? { "x-owner-token": ownToken } : {},
  }).then(async (r) => { if (!r.ok) setBuildError((await r.json().catch(() => ({}))).error ?? "cancel refused"); });

  const running = state.status === "running" && mode === "live";
  const cp = state.warehouse?.checkpoints[0];
  const rw = state.warehouse?.rewinds.find((r) => r.playable);
  const playUrl = state.winner && config ? `${config.preview_origin}/a/${state.winner.digest}/play.html` : null;
  const stats = useMemo(() => {
    const machines = Object.values(state.machines).filter((m) => m.role !== "warehouse");
    const forks = machines.filter((m) => m.forkMs !== undefined);
    return {
      vms: machines.length,
      forkMs: forks.length ? Math.round(forks.reduce((a, m) => a + (m.forkMs ?? 0), 0) / forks.length) : null,
      tests: state.tests.length,
      passed: state.tests.filter((t) => t.status === "passed").length,
    };
  }, [state.machines, state.tests]);
  const steps = useMemo(() => stepsOf(state), [state]);
  const feed = useMemo(() => feedOf(state, 5), [state]);
  const activeStep = steps.find((s) => s.state === "active")?.id;
  useEffect(() => { document.querySelector(".step.s-active")?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [activeStep]);

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <div className="logo">AI&nbsp;City</div>
          <div className="sub">every building is a Firecracker microVM on <b>Archil</b></div>
        </div>
        {running ? (
          <div className="headline">
            <span className="pulse" /> {state.headline}
            {ownToken && <button className="ghost" onClick={cancel}>Cancel</button>}
            {buildError && <span className="build-error" role="alert">{buildError}</span>}
          </div>
        ) : config?.access === "closed" ? (
          <div className="headline closed">
            {config.builds_disabled ? "Live builds are paused right now." : "Live builds are invite-only."} Watch a replay below.
          </div>
        ) : (
          <form className={`ask ${config?.access === "code" ? "with-code" : ""}`} onSubmit={(e) => { e.preventDefault(); build(); }}>
            <input value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Describe any game…" maxLength={config?.limits?.prompt_max ?? 300} />
            {config?.access === "code" && (
              <input className="code" type="password" autoComplete="off" value={accessCode} onChange={(e) => setAccessCode(e.target.value)}
                     placeholder="access code" aria-label="access code" maxLength={100} />
            )}
            <button className="primary" type="submit" disabled={!prompt.trim() || submitting || (config?.access === "code" && !accessCode.trim())}>
              {submitting ? "Starting…" : "Build game"}
            </button>
            {buildError && <div className="build-error" role="alert">{buildError}</div>}
            <label className="chaos" title="Demo switch: deliberately breaks one rival's renderer so you can watch it get rewound from the Archil checkpoint">
              chaos monkey
              <select value={chaos} onChange={(e) => setChaos(e.target.value)}>
                <option value="">off</option>
                {[["neon", "Neon"], ["cozy", "Cozy"], ["zen", "Zen"], ["toxic", "Toxic"]].slice(0, config?.rivals ?? 4).map(([k, l]) => <option key={k} value={k}>break {l}</option>)}
              </select>
            </label>
            <div className="ideas">{IDEAS.map((i) => <button type="button" key={i} onClick={() => setPrompt(i)}>{i}</button>)}</div>
          </form>
        )}
        <div className="badges">
          {mode === "replay" && <span className="badge replay">Replay</span>}
          {config && <span className={`badge ${config.backend}`}>{config.backend === "archil" ? "Archil microVMs" : "local machines (dev)"}</span>}
          {config && <span className={`badge ${config.live ? "live" : "fixture"}`}>{config.live ? config.model : "fixture builder"}</span>}
        </div>
      </header>

      <main className={`stage ${panel ? "panel-open" : "panel-closed"}`}>
        <div className="city">
          <City state={state} selected={selected} onSelect={select} auto={auto} onAuto={setAuto} command={command} rivals={config?.rivals ?? 4}
            inset={{ x: state.status !== "idle" && stepsOpen && vw > 700 ? (Math.min(300, Math.max(230, vw * 0.21)) + 16) * (vw >= 2200 ? 1.35 : 1) : 0, y: state.status === "idle" ? 0.1 : 0 }} />
          <div className="vignette" aria-hidden />

          {state.status !== "idle" && (
            <aside className={`pipeline glass ${stepsOpen ? "open" : "shut"}`} aria-label="Run steps">
              <button className="pipe-head" onClick={() => setStepsOpen((o) => !o)} aria-expanded={stepsOpen}>
                <span>Every step</span>
                <b>{steps.filter((s) => s.state === "done").length}/{steps.length}</b>
                <i className="bar"><i style={{ width: `${(steps.filter((s) => s.state === "done").length / steps.length) * 100}%` }} /></i>
              </button>
              <ol className="steps">
                {steps.map((st, i) => (
                  <li key={st.id} className={`step s-${st.state} tone-${st.tone ?? "amber"}`}>
                    <button onClick={() => st.focus && select(st.focus)} disabled={!st.focus} title={st.focus ? "Fly the camera there" : undefined}>
                      <span className="dot">{st.state === "done" ? "✓" : st.state === "failed" ? "!" : i + 1}</span>
                      <span className="txt"><b>{st.label}</b>{st.detail && <small>{st.detail}</small>}</span>
                    </button>
                  </li>
                ))}
              </ol>
              {feed.length > 0 && (
                <div className="feed" aria-live="polite">
                  <div className="feed-title">Live log</div>
                  <ul>{feed.map((f) => <li key={f.seq} className={`tone-${f.tone ?? "none"}`}><span>{(f.at / 1000).toFixed(1)}s</span>{f.text}</li>)}</ul>
                </div>
              )}
            </aside>
          )}

          {state.status !== "idle" && <div className="headline-float">{state.prompt && <q>{state.prompt}</q>}<span>{state.headline}</span></div>}

          <div className="hud-bottom">
            <div className="stats">
              {stats.vms > 0 && <div><b>{stats.vms}</b><span>microVMs</span></div>}
              {stats.forkMs !== null && <div><b>{(stats.forkMs / 1000).toFixed(1)}<small>s</small></b><span>fork a VM (memory + disk)</span></div>}
              {cp && <div><b>{cp.serverMs ?? cp.ms}<small>ms</small></b><span>disk checkpoint</span></div>}
              {rw && <div className="hot"><b>{((rw.playableMs ?? 0) / 1000).toFixed(1)}<small>s</small></b><span>rewind → playable</span></div>}
              {stats.tests > 0 && <div title="failed checks belong to builds that lost, or were broken on purpose by the chaos monkey"><b>{stats.passed}/{stats.tests}</b><span>checks passed</span></div>}
              {state.usage?.total_usd != null && <div><b>${state.usage.total_usd.toFixed(3)}</b><span>Archil compute</span></div>}
            </div>
            <div className="camera glass" role="group" aria-label="Camera" title="Drag to orbit · scroll to zoom · right-drag to pan">
              <button className={auto ? "on" : ""} onClick={() => { setAuto(!auto); if (!auto) view("orbit"); }} title="The camera follows the story: forks, checkpoints, rewinds, the winner">
                {auto ? "● Director cam" : "○ Free cam"}
              </button>
              <button onClick={() => view("overview")}>Overview</button>
              <button onClick={() => view("top")}>Top</button>
              <button onClick={() => view("street")}>Street</button>
            </div>
          </div>

          {state.winner && playUrl && (
            <div className="win glass">
              <div className="win-crown">★</div>
              <div className="win-title">{state.winner.style} wins</div>
              <div className="win-sub">digest <code>{state.winner.digest.slice(0, 12)}</code> · tested, played, verified</div>
              <button className="primary big" onClick={() => setPlaying(true)}>▶ Play</button>
              {state.share && <a className="share" href={state.share} target="_blank" rel="noreferrer">source on the Archil disk (share link, 7 days)</a>}
            </div>
          )}
          {state.status === "idle" && (
            <div className="empty">
              <h1>Ask for any game.</h1>
              <p>A workshop VM builds the foundation, then <b>pauses mid-session and forks its whole VM</b> (memory + disk) into rival builders. A sealed test lab and a
                 Chromium arcade judge every rival. The winner is yours to play, and it stays playable after every machine shuts down. <i>Drag to orbit the city.</i></p>
              <div className="flow">
                {["Prompt", "Workshop VM", "Checkpoint", "Fork ×4", "Hidden tests", "Arcade", "Rewind", "Winner"].map((x, i) => <span key={x} style={{ animationDelay: `${i * 0.12}s` }}>{x}</span>)}
              </div>
            </div>
          )}
          <button className="panel-toggle glass" onClick={() => setPanel((o) => !o)} aria-expanded={panel}>{panel ? "Hide details ›" : "‹ Details"}</button>
        </div>
        <div className="side"><Inspector state={state} selected={selected} onSelect={select} /></div>
      </main>

      <footer className="bottom">
        <Timeline state={state} onSelect={select} />
        <div className="runs">
          <span>Past runs:</span>
          {runs.filter((r, i, all) => all.findIndex((x) => x.prompt.trim().toLowerCase() === r.prompt.trim().toLowerCase()) === i).slice(0, 8).map((r) => (
            <span key={r.id} className={`run ${r.status}`}>
              <button onClick={() => replay(r.id)} title={r.prompt}>{r.prompt.slice(0, 28)}</button>
              {r.status === "running" && <button className="mini" onClick={() => follow(r.id)}>live</button>}
              <button className="mini" title="replay from the event log on the Archil disk" onClick={() => replay(r.id, 3, true)}>disk</button>
            </span>
          ))}
        </div>
      </footer>

      {playing && playUrl && (
        <div className="modal" onClick={() => setPlaying(false)}>
          <div className="player" onClick={(e) => e.stopPropagation()}>
            <div className="player-bar">
              <span>{state.winner?.style} · <code>{state.winner?.digest.slice(0, 12)}</code> · arrow keys / space</span>
              <button className="ghost" onClick={() => setPlaying(false)}>Back to city</button>
            </div>
            <iframe title="game" src={playUrl} sandbox="allow-scripts" allow="" ref={(f) => f?.focus()} />
          </div>
        </div>
      )}
    </div>
  );
}
