import { useEffect, useState } from "react";
import type { CityState, MachineView, WarehouseView } from "./state";

const ROLE_TITLE: Record<string, string> = { workshop: "Workshop", rival: "Rival workshop", lab: "Test Lab", arcade: "Arcade", warehouse: "Warehouse" };
const ROLE_BLURB: Record<string, string> = {
  workshop: "Builds the shared foundation, pauses, and is forked into every rival: each inherits its disk and memory, and the agent's conversation is cloned with it. It stays paused as the foundation moment, so a broken rival can be forked from it again.",
  rival: "A live fork of the workshop. It continues the same agent conversation in its own style, isolated from the other rivals.",
  lab: "Runs the contract checks plus hidden tests the Examiner wrote from the spec. Builders only ever see failure messages.",
  arcade: "Headless Chromium plays each bundle: it loads it, checks the canvas, presses keys and captures frames.",
  warehouse: "This run's Archil disk. Every build is published here; the lab and arcade read it through a read-only mount and confirm the digest. The foundation is checkpointed, and a broken rival is replaced by a fresh fork of the paused workshop, cross-checked against a branch of that checkpoint.",
};

export function Inspector({ state, selected, onSelect }: { state: CityState; selected?: string; onSelect: (k?: string) => void }) {
  const m = selected ? state.machines[selected] : undefined;
  const [tab, setTab] = useState("output");
  useEffect(() => setTab("output"), [selected]);

  if (!m) return <Overview state={state} onSelect={onSelect} />;
  if (m.role === "warehouse" && state.warehouse) return <WarehousePanel state={state} wh={state.warehouse} />;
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
        {m.mounts?.map((mt) => <Fact key={mt} k="mount" v={`${mt} · warehouse disk`} />)}
        {m.network && <Fact k="network" v={m.network} />}
        {m.chaos && <Fact k="chaos monkey" v="renderer deliberately broken (demo)" hot />}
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
        {score && <ScoreCard s={score} winner={state.winner?.rival === score.rival} />}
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
      {state.scores.length > 0 && (<><h4>Scores</h4>{state.scores.map((s) => <ScoreCard key={s.rival} s={s} winner={state.winner?.rival === s.rival} />)}</>)}
      {state.error && <div className="error">{state.error}</div>}
    </aside>
  );
}

function WarehousePanel({ state, wh }: { state: CityState; wh: WarehouseView }) {
  const [files, setFiles] = useState<{ key: string; size: number }[] | null>(null);
  const [branches, setBranches] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<{ key: string; sha256: string; bytes: number; text: string } | null>(null);
  const published = wh.published.length;
  useEffect(() => {
    if (!state.runId) return;
    fetch(`/api/runs/${state.runId}/warehouse`).then(async (r) => {
      const j = await r.json();
      if (!r.ok) { setErr(j.error ?? `HTTP ${r.status}`); return; }
      setFiles(j.files); setBranches(j.branches ?? []); setErr(null);
    }).catch((e) => setErr(String(e)));
  }, [state.runId, published, wh.branches.length]);
  const openFile = (key: string) => fetch(`/api/runs/${state.runId}/warehouse/file?key=${encodeURIComponent(key)}`)
    .then((r) => r.json()).then((j) => j.text !== undefined ? setOpen(j) : setErr(j.error));
  const label = (path: string) => path === "foundation" ? "foundation" : `${wh.published.find((p) => p.path === path)?.rival?.replace(/-[a-z0-9]+$/, "") ?? "bundle"} · ${path.slice(8, 16)}`;
  const groups = new Map<string, { key: string; size: number }[]>();
  for (const f of files ?? []) { const g = f.key.split("/").slice(0, -1).join("/"); groups.set(g, [...(groups.get(g) ?? []), f]); }
  const cp = wh.checkpoints[0];
  return (
    <aside className="inspector">
      <div className="insp-head">
        <div><div className="insp-role">Warehouse · Archil disk</div><div className="insp-name">{wh.disk}</div></div>
        <span className="phase ph-ready">{wh.kind}</span>
      </div>
      <p className="blurb">{ROLE_BLURB.warehouse}</p>
      <div className="facts">
        <Fact k="disk id" v={wh.id} />
        <Fact k="readers" v={`lab + arcade · ${wh.mount} read-only`} />
        <Fact k="builders" v="no mount, no credential (they stay forkable)" />
        {cp && <Fact k={`checkpoint "${cp.name}"`} v={`${cp.serverMs ?? cp.ms} ms checkpoint command · ${cp.ms} ms round trip`} hot />}
        {wh.branches.map((b) => <Fact key={b.name} k={`branch "${b.name}"`} v={`${b.ms} ms from "${b.from}"`} hot />)}
        {wh.retainedHours && <Fact k="after the run" v={`disk kept ${wh.retainedHours} h, then deleted`} />}
      </div>

      {wh.rewinds.length > 0 && <h4>Rewinds</h4>}
      {wh.rewinds.map((r) => (
        <div key={r.branch} className={`score ${r.playable ? "winner" : ""}`}>
          <div><b>{r.style}</b> · {r.playable ? "⏪ rewound, playable again" : "rewind failed"}</div>
          <div className="muted small">why: {shortReason(r.reason)}</div>
          {r.reason && r.reason.length > 60 && <details className="small muted"><summary>details</summary>{r.reason}</details>}
          {r.playable && (
            <div className="score-grid">
              {r.forkMs != null && <><span>fork the paused workshop VM</span><b>{(r.forkMs / 1000).toFixed(1)} s</b></>}
              {r.vmDigest && <><span>VM files = checkpoint</span><b>{r.vmDigest.slice(0, 8)} = {r.to?.slice(0, 8)}</b></>}
              <span>branch from checkpoint</span><b>{r.branchMs} ms</b>
              <span>mount branch in arcade</span><b>{r.mountMs} ms</b>
              <span>until Chromium passes</span><b>{((r.playableMs ?? 0) / 1000).toFixed(1)} s</b>
            </div>
          )}
          {r.error && <div className="error">{r.error}</div>}
        </div>
      ))}
      {wh.chaos.map((c) => <div key={c.rival} className="note">Chaos monkey (demo switch): {c.style}: {c.what}.</div>)}

      <h4>Verified reads</h4>
      <ul className="tests">
        {wh.verified.map((v, i) => (
          <li key={i} className={v.match ? "passed" : "failed"}>
            <span className="dot" /><span className="suite">{v.by.replace(/-[a-z0-9]+$/, "")}</span>
            <code>{v.path.replace("/mnt/", "").slice(0, 34)}</code> · {v.got.slice(0, 10)} {v.match ? "=" : "≠"} {v.digest.slice(0, 10)} · {v.ms} ms
          </li>
        ))}
        {wh.verified.length === 0 && <li className="muted">No reads yet.</li>}
      </ul>

      <h4>Files on the disk {branches.length > 0 && <span className="muted">· branches: {branches.join(", ")}</span>}</h4>
      {err && <div className="error">{err}</div>}
      {[...groups.entries()].map(([g, fs]) => (
        <div key={g} className="tgroup">
          <div className="muted small">{label(g)}</div>
          <ul className="files">{fs.map((f) => (
            f.key.endsWith("/DIGEST") ? null : <li key={f.key}><button className="linkish" onClick={() => openFile(f.key)}><code>{f.key.split("/").pop()}</code></button><span>{f.size.toLocaleString()} B</span></li>
          ))}</ul>
        </div>
      ))}
      {open && (
        <div className="filebox">
          <div className="filebox-head"><code>{open.key.length > 40 ? `…${open.key.slice(-38)}` : open.key}</code><button className="ghost" onClick={() => setOpen(null)}>close</button></div>
          <div className="muted small">{open.bytes.toLocaleString()} bytes · sha256 {open.sha256.slice(0, 16)}… · read live from the Archil disk</div>
          <pre>{open.text.slice(0, 6000)}{open.text.length > 6000 ? "\n…" : ""}</pre>
        </div>
      )}
    </aside>
  );
}

/** One line a viewer can read ("renderer crashed → blank canvas") instead of the raw test output. */
function shortReason(r?: string) {
  if (!r) return "";
  if (/chaos monkey|pageerror/.test(r) && /blank/.test(r)) return "renderer crashed → blank canvas";
  if (/blank/.test(r)) return "blank canvas";
  if (/no bundle|never produced/.test(r)) return "never produced a game";
  return r.split(";")[0].slice(0, 60);
}
