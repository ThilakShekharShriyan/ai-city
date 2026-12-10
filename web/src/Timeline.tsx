import type { CityState } from "./state";

const MARK: Record<string, string> = {
  "machine.booting": "boot", "machine.ready": "ready", "machine.forked": "fork", "artifact.created": "artifact",
  "parcel.sent": "parcel", "examiner.sealed": "sealed", "winner": "winner", "machine.retired": "retired",
  "run.failed": "fail", "machine.failed": "fail", "score": "score", "share.created": "share",
};

export function Timeline({ state, onSelect }: { state: CityState; onSelect: (k?: string) => void }) {
  const marks = state.events.filter((e) => MARK[e.type]);
  const end = Math.max(state.now, 1);
  return (
    <div className="timeline">
      <div className="tl-track">
        {marks.map((e) => {
          const key = state.idToKey[e.instance_id ?? ""] ?? e.payload?.name;
          return (
            <button key={e.seq} className={`tl-mark m-${MARK[e.type]}`} style={{ left: `${(e.elapsed_ms / end) * 100}%` }}
              title={`${(e.elapsed_ms / 1000).toFixed(1)}s · ${e.type}${key ? ` · ${key}` : ""}`} onClick={() => key && onSelect(key)} />
          );
        })}
      </div>
      <div className="tl-legend">
        <span className="m-boot">boot</span><span className="m-fork">fork</span><span className="m-parcel">handoff</span>
        <span className="m-sealed">tests sealed</span><span className="m-winner">winner</span><span className="m-retired">shutdown</span>
        <span className="tl-clock">{(state.now / 1000).toFixed(1)}s</span>
      </div>
    </div>
  );
}
