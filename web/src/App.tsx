import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { City } from "./city/City";
import { Inspector } from "./Inspector";
import { Timeline } from "./Timeline";
import { initialState, reduce, type CityEvent, type CityState } from "./state";

interface Config { backend: string; vault: string; live: boolean; model: string; preview_origin: string; rivals: number }
interface RunRow { id: string; prompt: string; status: string; created_at: number; winner: string | null }

type Action = { type: "event"; e: CityEvent } | { type: "reset" };
const reducer = (s: CityState, a: Action) => (a.type === "reset" ? initialState() : reduce(s, a.e));

const IDEAS = ["neon snake", "a breakout where the bricks fight back", "2048 but the tiles are planets", "flappy bird in a thunderstorm", "asteroids with a gravity well"];

export function App() {
  const [state, dispatch] = useReducer(reducer, undefined, initialState);
  const [config, setConfig] = useState<Config | null>(null);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [prompt, setPrompt] = useState(IDEAS[1]);
  const [selected, setSelected] = useState<string | undefined>();
  const [mode, setMode] = useState<"live" | "replay">("live");
  const [playing, setPlaying] = useState(false);
  const source = useRef<EventSource | null>(null);
  const replayTimer = useRef<number | null>(null);

  const refreshRuns = useCallback(() => fetch("/api/runs").then((r) => r.json()).then((j) => setRuns(j.runs ?? [])).catch(() => {}), []);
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
      if (["run.finished", "run.failed", "run.cancelled"].includes(e.type)) refreshRuns();
    });
    source.current = es;
  }, [refreshRuns]);

  const replay = useCallback(async (runId: string, speed = 3, fromVault = false) => {
    stopAll();
    dispatch({ type: "reset" });
    setMode("replay");
    setSelected(undefined);
    history.replaceState(null, "", `?replay=${runId}`);
    const j = await fetch(`/api/runs/${runId}/replay${fromVault ? "?source=vault" : ""}`).then((r) => r.json());
    const events: CityEvent[] = j.events ?? [];
    let i = 0;
    const tick = () => {
      if (i >= events.length) return;
      const e = events[i++];
      dispatch({ type: "event", e });
      const next = events[i];
      if (!next) return;
      const gap = Math.min(2500, Math.max(0, (next.elapsed_ms - e.elapsed_ms) / speed));
      replayTimer.current = window.setTimeout(tick, gap);
    };
    tick();
  }, []);

  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (q.get("run")) follow(q.get("run")!);
    else if (q.get("replay")) replay(q.get("replay")!);
    return stopAll;
  }, [follow, replay]);

  const build = async () => {
    const res = await fetch("/api/runs", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt, idempotencyKey: `${prompt}:${Math.floor(Date.now() / 3000)}` }),
    }).then((r) => r.json());
    if (res.run) { follow(res.run.id); refreshRuns(); }
  };
  const cancel = () => state.runId && fetch(`/api/runs/${state.runId}/cancel`, { method: "POST" });

  const running = state.status === "running" && mode === "live";
  const playUrl = state.winner && config ? `${config.preview_origin}/a/${state.winner.digest}/play.html` : null;
  const stats = useMemo(() => {
    const machines = Object.values(state.machines);
    const forks = machines.filter((m) => m.forkMs !== undefined);
    return {
      vms: machines.length,
      forkMs: forks.length ? Math.round(forks.reduce((a, m) => a + (m.forkMs ?? 0), 0) / forks.length) : null,
      tests: state.tests.length,
      passed: state.tests.filter((t) => t.status === "passed").length,
    };
  }, [state.machines, state.tests]);

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <div className="logo">AI&nbsp;City</div>
          <div className="sub">every building is a Firecracker microVM on <b>Archil</b></div>
        </div>
        {!running ? (
          <form className="ask" onSubmit={(e) => { e.preventDefault(); build(); }}>
            <input value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Describe any game…" maxLength={300} />
            <button className="primary" type="submit" disabled={!prompt.trim()}>Build game</button>
            <div className="ideas">{IDEAS.map((i) => <button type="button" key={i} onClick={() => setPrompt(i)}>{i}</button>)}</div>
          </form>
        ) : (
          <div className="headline">
            <span className="pulse" /> {state.headline}
            <button className="ghost" onClick={cancel}>Cancel</button>
          </div>
        )}
        <div className="badges">
          {mode === "replay" && <span className="badge replay">Replay</span>}
          {config && <span className={`badge ${config.backend}`}>{config.backend === "archil" ? "Archil microVMs" : "local machines (dev)"}</span>}
          {config && <span className={`badge ${config.live ? "live" : "fixture"}`}>{config.live ? config.model : "fixture builder"}</span>}
        </div>
      </header>

      <main className="stage">
        <div className="city">
          <City state={state} selected={selected} onSelect={setSelected} />
          {state.status !== "idle" && <div className="headline-float">{state.prompt && <q>{state.prompt}</q>}<span>{state.headline}</span></div>}
          <div className="stats">
            <div><b>{stats.vms}</b><span>microVMs</span></div>
            <div><b>{stats.forkMs ?? "—"}{stats.forkMs !== null && <small>ms</small>}</b><span>avg live fork</span></div>
            <div><b>{stats.passed}/{stats.tests}</b><span>checks passed</span></div>
            <div><b>{state.usage?.total_usd != null ? `$${state.usage.total_usd.toFixed(3)}` : "—"}</b><span>compute cost</span></div>
          </div>
          {state.winner && playUrl && (
            <div className="win">
              <div className="win-title">{state.winner.style} wins</div>
              <div className="win-sub">digest <code>{state.winner.digest.slice(0, 12)}</code> · tested, played, verified</div>
              <button className="primary big" onClick={() => setPlaying(true)}>▶ Play</button>
              {state.share && <a className="share" href={state.share} target="_blank" rel="noreferrer">share link (7 days, from the Archil disk)</a>}
            </div>
          )}
          {state.status === "idle" && (
            <div className="empty">
              <h1>Ask for any game.</h1>
              <p>A workshop VM builds the foundation, then <b>forks itself while running</b> into rival builders. A sealed test lab and a
                 Chromium arcade judge every rival. The winner is yours to play, and it stays playable after every machine shuts down.</p>
            </div>
          )}
        </div>
        <Inspector state={state} selected={selected} onSelect={setSelected} />
      </main>

      <footer className="bottom">
        <Timeline state={state} onSelect={setSelected} />
        <div className="runs">
          <span>Past runs:</span>
          {runs.slice(0, 8).map((r) => (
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
