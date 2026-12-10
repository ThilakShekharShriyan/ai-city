import { useEffect, useState } from "react";
import type { CityState, MachineView } from "./state";

const ROLE_TITLE: Record<string, string> = { workshop: "Workshop", rival: "Rival workshop", lab: "Test Lab", arcade: "Arcade" };
const ROLE_BLURB: Record<string, string> = {
  workshop: "Builds the shared foundation, then forks itself while running. Each rival inherits its disk, memory and conversation.",
  rival: "A live fork of the workshop. It continues the same agent conversation in its own style, isolated from the other rivals.",
  lab: "Runs the contract checks plus hidden tests the Examiner wrote from the spec. Builders only ever see failure messages.",
  arcade: "Headless Chromium plays each bundle: it loads it, checks the canvas, presses keys and captures frames.",
};

export function Inspector({ state, selected, onSelect }: { state: CityState; selected?: string; onSelect: (k?: string) => void }) {
  const m = selected ? state.machines[selected] : undefined;
  const [tab, setTab] = useState("output");
  useEffect(() => setTab("output"), [selected]);

  if (!m) return <Overview state={state} onSelect={onSelect} />;
  return (
    <aside className="inspector">
      <div className="insp-head">
        <div>
          <div className="insp-role">{ROLE_TITLE[m.role]}{m.style ? ` · ${m.style}` : ""}</div>
          <div className="insp-name">{m.key}</div>
        </div>
        <span className={`phase ph-${m.phase}`}>{m.phase}</span>
      </div>
      <p className="blurb">{ROLE_BLURB[m.role]}</p>
      <div className="facts">
        {m.id && <Fact k="sandbox" v={m.id} />}
        {m.image && <Fact k="image" v={m.image} />}
        {m.vcpu && <Fact k="shape" v={`${m.vcpu} vCPU · ${((m.memMiB ?? 0) / 1024).toFixed(1)} GiB`} />}
        {m.kernel && <Fact k="kernel" v={m.kernel} />}
        {m.createMs !== undefined && <Fact k="create → ready" v={`${m.createMs.toLocaleString()} ms`} />}
        {m.forkMs !== undefined && <Fact k="live fork" v={`${m.forkMs.toLocaleString()} ms from ${m.forkedFrom}`} hot />}
        {m.usd != null && <Fact k="compute cost" v={`$${m.usd.toFixed(4)}`} />}
      </div>
      <div className="tabs">
        {["output", "activity", "events"].map((t) => <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{t}</button>)}
      </div>
      <div className="tab-body">
        {tab === "output" && <Output state={state} m={m} />}
        {tab === "activity" && (
          <ol className="actions">
            {m.actions.length === 0 && <li className="muted">No agent actions on this machine.</li>}
            {[...m.actions].reverse().map((a, i) => (
              <li key={i}><span className="t">{(a.at / 1000).toFixed(1)}s</span><span className={`tool tool-${a.tool}`}>{a.tool}</span>{a.summary}</li>
            ))}
          </ol>
        )}
        {tab === "events" && (
          <ol className="raw">
            {state.events.filter((e) => state.idToKey[e.instance_id ?? ""] === m.key || e.payload?.name === m.key).slice(-80).reverse().map((e) => (
              <li key={e.seq}><span className="t">#{e.seq}</span> <b>{e.type}</b> <code>{JSON.stringify(e.payload).slice(0, 160)}</code></li>
            ))}
          </ol>
        )}
      </div>
    </aside>
  );
}

function Output({ state, m }: { state: CityState; m: MachineView }) {
  if (m.role === "workshop" || m.role === "rival") {
    const mine = state.artifacts.filter((a) => (m.role === "rival" ? a.rival === m.key : a.label === "foundation"));
    const score = state.scores.find((s) => s.rival === m.key);
    return (
      <div>
        {m.note && <div className="note">“{m.note}”</div>}
        <h4>Files</h4>
        <ul className="files">{Object.entries(m.files).map(([f, b]) => <li key={f}><code>{f}</code><span>{b.toLocaleString()} B</span></li>)}</ul>
        {mine.length > 0 && <><h4>Artifacts</h4><ul className="files">{mine.map((a) => <li key={a.digest}><code>{a.digest.slice(0, 16)}</code><span>{a.attempt ? `attempt ${a.attempt}` : a.label}</span></li>)}</ul></>}
        {score && <ScoreCard s={score} winner={state.winner?.digest === score.digest} />}
        {m.role === "rival" && <Frames state={state} rival={m.key} />}
      </div>
    );
  }
  if (m.role === "lab") {
    const rivals = [...new Set(state.tests.filter((t) => t.suite !== "browser").map((t) => t.rival))];
    return (
      <div>
        {state.examiner && <div className="note">{state.examiner.writing ? "The Examiner is writing hidden tests from DESIGN.md…" : `${state.examiner.tests} hidden tests sealed${state.examiner.note ? ` · ${state.examiner.note}` : ""}`}</div>}
        {rivals.map((r) => <TestGroup key={r} state={state} rival={r} filter={(s) => s !== "browser"} />)}
        {rivals.length === 0 && <p className="muted">Waiting for the first parcel.</p>}
      </div>
    );
  }
  const rivals = [...new Set(state.tests.filter((t) => t.suite === "browser").map((t) => t.rival))];
  return (
    <div>
      {rivals.map((r) => (<div key={r}><Frames state={state} rival={r} /><TestGroup state={state} rival={r} filter={(s) => s === "browser"} /></div>))}
      {rivals.length === 0 && <p className="muted">The arcade plays each game after the lab.</p>}
    </div>
  );
}

function TestGroup({ state, rival, filter }: { state: CityState; rival: string; filter: (suite: string) => boolean }) {
  const ts = state.tests.filter((t) => t.rival === rival && filter(t.suite));
  const byDigest = [...new Set(ts.map((t) => t.digest))];
  return (
    <div className="tgroup">
      <h4>{state.machines[rival]?.style ?? rival}</h4>
      {byDigest.map((d, i) => (
        <div key={d}>
          {byDigest.length > 1 && <div className="muted small">attempt {i + 1} · <code>{d.slice(0, 10)}</code></div>}
          <ul className="tests">
            {ts.filter((t) => t.digest === d).map((t, k) => (
              <li key={k} className={t.status}>
                <span className="dot" /><span className="suite">{t.suite}</span>{t.name}
                {t.message && <div className="msg">{t.message}</div>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function Frames({ state, rival }: { state: CityState; rival: string }) {
  const fs = state.frames.filter((f) => f.rival === rival);
  if (!fs.length) return null;
  return <div className="frames">{fs.slice(-3).map((f) => <img key={f.url} src={f.url} alt={`${rival} ${f.frame}`} />)}</div>;
}

function ScoreCard({ s, winner }: { s: CityState["scores"][number]; winner: boolean }) {
  return (
    <div className={`score ${winner ? "winner" : ""}`}>
      <div><b>{s.style ?? s.rival}</b> · {winner ? "🏆 winner" : s.gates ? "passed the gates" : "failed a gate"}</div>
      <div className="score-grid">
        <span>contract</span><b>{s.contract.passed}/{s.contract.passed + s.contract.failed}</b>
        <span>hidden</span><b>{s.hidden.passed}/{s.hidden.passed + s.hidden.failed}</b>
        <span>browser</span><b>{s.browser.passed}/{s.browser.passed + s.browser.failed}</b>
        {s.critic && <><span>critic</span><b>{s.critic.score}/10</b></>}
      </div>
      {s.critic?.reason && <div className="muted small">{s.critic.reason}</div>}
    </div>
  );
}

function Fact({ k, v, hot }: { k: string; v: string; hot?: boolean }) {
  return <div className={`fact ${hot ? "hot" : ""}`}><span>{k}</span><code>{v}</code></div>;
}

function Overview({ state, onSelect }: { state: CityState; onSelect: (k?: string) => void }) {
  const ms = Object.values(state.machines);
  return (
    <aside className="inspector">
      <div className="insp-head"><div><div className="insp-role">City</div><div className="insp-name">{state.runId ?? "no run yet"}</div></div></div>
      {state.prompt && <p className="blurb">“{state.prompt}”</p>}
      <div className="facts">
        {state.backend && <Fact k="machines" v={state.backend === "archil" ? "Archil Firecracker microVMs" : "local (dev)"} />}
        {state.vault && <Fact k="vault" v={state.vault} />}
        {state.mode && <Fact k="builder" v={state.mode === "live" ? "Claude agents" : "fixture"} />}
      </div>
      <h4>Machines</h4>
      <ul className="mlist">
        {ms.map((m) => (
          <li key={m.key} onClick={() => onSelect(m.key)}>
            <span className={`phase ph-${m.phase}`}>{m.phase}</span>
            <b>{m.style ?? m.role}</b><span className="muted">{m.status}</span>
          </li>
        ))}
        {ms.length === 0 && <li className="muted">Click Build game to light up the city. Click any building to inspect its machine.</li>}
      </ul>
      {state.scores.length > 0 && (<><h4>Scores</h4>{state.scores.map((s) => <ScoreCard key={s.digest} s={s} winner={state.winner?.digest === s.digest} />)}</>)}
      {state.error && <div className="error">{state.error}</div>}
    </aside>
  );
}
