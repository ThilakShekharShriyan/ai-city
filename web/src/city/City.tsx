import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls, PerformanceMonitor } from "@react-three/drei";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { CityEvent, CityState, MachineView, Parcel, WarehouseView } from "../state";
import { Arcade, Lab, Rival, RewindVortex, Warehouse, Workshop } from "./buildings";
import { Beam, Conduit, Drones, Effects, FOG, Ground, GroundRing, Hologram, Motes, Sky, Skyline } from "./fx";
import { HOME, PALETTE, SIZE, STYLE_ACCENT, accentOf, clamp01, easeOutBack, easeOutCubic, now, positionOf, pulse, rivalSlot, titleOf, type V3 } from "./layout";

export { PALETTE, positionOf };
export type CamView = "overview" | "top" | "street" | "orbit";
export interface CamCommand { view: CamView; n: number }

// Labels are plain DOM in one overlay next to the canvas; 3D only holds invisible anchors. (drei's <Html>
// gives every label its own React root, and mounting/unmounting those inside the R3F commit races in React 19.)
type Anchors = Map<string, THREE.Object3D>;
const AnchorCtx = createContext<Anchors>(new Map());
function Anchor({ id, y }: { id: string; y: number }) {
  const anchors = useContext(AnchorCtx);
  const ref = useRef<THREE.Group>(null);
  useEffect(() => { const g = ref.current!; anchors.set(id, g); return () => { if (anchors.get(id) === g) anchors.delete(id); }; }, [anchors, id]);
  return <group ref={ref} position={[0, y, 0]} />;
}
function Projector({ anchors, els }: { anchors: Anchors; els: Map<string, HTMLElement> }) {
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera, size }) => {
    for (const [id, el] of els) {
      const a = anchors.get(id);
      if (!a) { el.style.visibility = "hidden"; continue; }
      a.getWorldPosition(v);
      const dist = v.distanceTo(camera.position);
      v.project(camera);
      if (v.z > 1 || Math.abs(v.x) > 1.15 || Math.abs(v.y) > 1.15) { el.style.visibility = "hidden"; continue; }
      el.style.visibility = "visible";
      el.style.zIndex = String(Math.max(1, 1000 - Math.round(dist * 10)));
      el.style.transform = `translate(-50%, -100%) translate(${((v.x + 1) / 2) * size.width}px, ${((1 - v.y) / 2) * size.height}px)`;
    }
  }, 2);
  return null;
}

interface Shot { target: V3; pos: V3; until: number; prio: number }
const OVERVIEW_T: V3 = [0.3, 1.0, 0.4];
const DIR = (x: number, y: number, z: number, d: number): V3 => { const l = Math.hypot(x, y, z); return [(x / l) * d, (y / l) * d, (z / l) * d]; };
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const closeUp = (p: V3, d = 13, side = 0.55): V3 => add([p[0], 1.3, p[2]], DIR(side, 0.5, 0.85, d));

/** The camera: free orbit when the user grabs it, otherwise it follows the story (fork, checkpoint, rewind, winner). */
function Director({ shot, auto, idle, onGrab, inset }: { shot: React.MutableRefObject<Shot | null>; auto: boolean; idle: boolean; onGrab: () => void; inset: { x: number; y: number } }) {
  const { camera, size, scene } = useThree();
  const controls = useRef<any>(null);
  const wantP = useMemo(() => new THREE.Vector3(), []), wantT = useMemo(() => new THREE.Vector3(), []);
  const first = useRef(true);
  const offset = useRef("");
  useFrame((_, dt) => {
    const c = controls.current; if (!c) return;
    // Keep the city centred in the part of the canvas the HUD panels don't cover.
    const key = `${size.width}x${size.height}:${inset.x}:${inset.y}`;
    if (key !== offset.current) {
      offset.current = key;
      (camera as THREE.PerspectiveCamera).setViewOffset(size.width, size.height, -inset.x / 2, -inset.y * size.height, size.width, size.height);
    }
    // Portrait screens: widen the lens first (up to 58°), then stand further back for the rest.
    const need = Math.max(1, 1.5 / (size.width / size.height)) * Math.tan((18 * Math.PI) / 180);
    const cam = camera as THREE.PerspectiveCamera;
    const fov = Math.min(58, (2 * Math.atan(need) * 180) / Math.PI);
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    const fit = need / Math.tan((fov * Math.PI) / 360);
    const fog = scene.fog as THREE.Fog | null;
    if (fog) { fog.near = 34 * fit; fog.far = 95 * fit; }
    c.maxDistance = 70 * fit;
    const s = shot.current && now() < shot.current.until ? shot.current : null;
    c.autoRotate = idle && auto && !s;
    if (s) {
      wantT.set(...s.target);
      wantP.set(...s.pos).sub(wantT).multiplyScalar(fit).add(wantT);
    } else if (auto && !idle) {
      const a = 0.72 + Math.sin(now() * 0.06) * 0.42;
      wantT.set(...OVERVIEW_T);
      wantP.set(Math.sin(a) * 27 * fit, 17.5 * fit, Math.cos(a) * 27 * fit).add(wantT);
    } else if (first.current) {
      wantT.set(...OVERVIEW_T); wantP.set(18 * fit, 17.5 * fit, 21 * fit).add(wantT);
    } else return;
    const k = first.current ? 1 : 1 - Math.exp(-dt * 1.9);
    first.current = false;
    camera.position.lerp(wantP, k);
    c.target.lerp(wantT, k);
  });
  return (
    <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.08} minDistance={7} maxDistance={70} minPolarAngle={0.12} maxPolarAngle={1.5}
      autoRotateSpeed={0.55} onStart={onGrab} touches={{ ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN }} />
  );
}

/** Buildings rise out of the ground when they boot; forks fly out of the workshop and solidify from a hologram. */
function Building({ m, all, state, selected, hovered, onSelect, onHover, frameUrl, winner, wh }: {
  m: MachineView; all: MachineView[]; state: CityState; selected: boolean; hovered: boolean; onSelect: (k: string) => void; onHover: (k?: string) => void;
  frameUrl?: string; winner: boolean; wh?: WarehouseView;
}) {
  const pos = positionOf(m, all);
  const parent = m.forkedFrom ? all.find((x) => x.key === m.forkedFrom) ?? state.machines[m.forkedFrom] : undefined;
  const from = parent ? positionOf(parent, all) : undefined;
  const g = useRef<THREE.Group>(null);
  const born = useRef(now());
  const size = SIZE[m.role];
  const accent = accentOf(m);
  useFrame(() => {
    if (!g.current) return;
    const k = clamp01((now() - born.current) / (from ? 1.7 : 1.3));
    if (from) {
      const e = easeOutCubic(k);
      g.current.position.set(from[0] + (pos[0] - from[0]) * e, Math.sin(k * Math.PI) * 2.6, from[2] + (pos[2] - from[2]) * e);
      g.current.scale.setScalar(0.25 + 0.75 * easeOutBack(k));
      g.current.rotation.y = (1 - e) * Math.PI * 1.5;
    } else {
      g.current.position.set(pos[0], 0, pos[2]);
      g.current.scale.set(1, Math.max(0.02, easeOutBack(k)), 1);
    }
  });
  const dim = m.phase === "retired" && !winner ? 0.5 : 1;
  const handlers = {
    onClick: (e: any) => { e.stopPropagation(); onSelect(m.key); },
    onPointerOver: (e: any) => { e.stopPropagation(); onHover(m.key); },
    onPointerOut: () => onHover(undefined),
  };
  const locked = !!m.network && /lock|deny/.test(m.network) && !/failed/.test(m.network) && m.phase !== "retired";
  const r = Math.max(size[0], size[2]) * 0.72;
  return (
    <>
      <group ref={g} {...handlers}>
        {m.role === "workshop" && <Workshop m={m} dim={dim} />}
        {m.role === "rival" && <Rival m={m} dim={dim} winner={winner} />}
        {m.role === "lab" && <Lab m={m} dim={dim} state={state} rivals={all.filter((x) => x.role === "rival")} />}
        {m.role === "arcade" && <Arcade m={m} dim={dim} frameUrl={frameUrl} winner={winner} />}
        {m.role === "warehouse" && wh && <Warehouse m={m} wh={wh} />}
        <Hologram size={size} color={m.slotKey ? PALETTE.ice : accent} opacity={0.9} fadeIn={{ born: born.current, life: from ? 2.6 : 1.8 }} />
        <Anchor id={`m:${m.key}`} y={size[1] + 0.55} />
        {locked && <GroundRing radius={r + 0.25} color={PALETTE.mint} speed={0.15} width={0.05} dashes={40} opacity={0.55} />}
        {(selected || hovered) && <GroundRing radius={r + 0.5} color={selected ? PALETTE.amber : PALETTE.ivory} speed={0.6} width={0.14} dashes={18} />}
      </group>
      {from && <Beam from={[from[0], 1.6, from[2]]} to={[pos[0], 1.1, pos[2]]} color={m.slotKey ? PALETTE.ice : accent} life={m.slotKey ? 3.6 : 2.4} radius={m.slotKey ? 0.14 : 0.08} />}
      {m.slotKey && <group position={[pos[0], 0, pos[2]]}><RewindVortex color={PALETTE.ice} /></group>}
    </>
  );
}

/** A build in transit: a glowing crate on an arc, with a comet tail. */
function ParcelMesh({ p, from, to }: { p: Parcel; from: V3; to: V3 }) {
  const ref = useRef<THREE.Group>(null);
  const tail = useRef<(THREE.Mesh | null)[]>([]);
  const start = useRef(now());
  const [gone, setGone] = useState(false);
  const at = (k: number, out: THREE.Vector3) => {
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    return out.set(from[0] + (to[0] - from[0]) * e, 1.6 + Math.sin(e * Math.PI) * 3.4, from[2] + (to[2] - from[2]) * e);
  };
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    if (!ref.current) return;
    const k = (now() - start.current) / 1.7;
    if (k >= 1) { if (!gone) setGone(true); return; }
    at(k, ref.current.position);
    ref.current.rotation.set(k * 5, k * 7, 0);
    tail.current.forEach((t, i) => { if (t) { at(Math.max(0, k - (i + 1) * 0.035), v); t.position.copy(v); t.scale.setScalar(0.2 * (1 - i / 7)); } });
  });
  if (gone) return null;
  const c = new THREE.Color(PALETTE.amber).multiplyScalar(3);
  return (
    <>
      <group ref={ref}>
        <mesh><boxGeometry args={[0.42, 0.42, 0.42]} /><meshBasicMaterial color={c} /></mesh>
        <Anchor id={`p:${p.seq}`} y={0.45} />
      </group>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <mesh key={i} ref={(t) => { tail.current[i] = t; }}><sphereGeometry args={[1, 8, 6]} /><meshBasicMaterial color={c} transparent opacity={0.55 - i * 0.08} depthWrite={false} blending={THREE.AdditiveBlending} /></mesh>
      ))}
    </>
  );
}

/** Before a run starts, the plaza shows where each microVM will stand. */
function Blueprints({ machines, rivals }: { machines: MachineView[]; rivals: number }) {
  const has = (role: string) => machines.some((m) => m.role === role);
  const live = machines.filter((m) => m.role === "rival").length;
  return (
    <>
      {(["workshop", "warehouse", "lab", "arcade"] as const).filter((r) => !has(r)).map((r) => (
        <group key={r} position={HOME[r]}><Hologram size={SIZE[r]} color={r === "warehouse" ? PALETTE.mint : "#4f8fff"} opacity={0.5} /><Anchor id={`b:${r}`} y={SIZE[r][1] + 0.5} /></group>
      ))}
      {live === 0 && Array.from({ length: rivals }, (_, i) => (
        <group key={i} position={rivalSlot(i, rivals)}><Hologram size={SIZE.rival} color={Object.values(STYLE_ACCENT)[i % 4]} opacity={0.4} />{i === 0 && <Anchor id="b:rivals" y={SIZE.rival[1] + 0.5} />}</group>
      ))}
    </>
  );
}
const BLUEPRINT_LABEL: Record<string, string> = { workshop: "Workshop VM", warehouse: "Archil disk", lab: "Test Lab VM", arcade: "Arcade VM", rivals: "forked rival VMs" };

export function City({ state, selected, onSelect, auto, onAuto, command, rivals = 4, inset }: {
  state: CityState; selected?: string; onSelect: (k?: string) => void; auto: boolean; onAuto: (a: boolean) => void; command: CamCommand | null; rivals?: number; inset: { x: number; y: number };
}) {
  const everyone = Object.values(state.machines);
  const all = everyone.filter((m) => !m.replacedBy);
  const recentParcels = state.parcels.filter((p) => state.now - p.at < 2500 || state.parcels.length - state.parcels.indexOf(p) <= 1);
  const winnerFrame = state.winner && state.frames.filter((f) => f.digest === state.winner!.digest).at(-1);
  const frameUrl = (winnerFrame ?? state.frames.at(-1))?.url;
  const anchors = useMemo<Anchors>(() => new Map(), []);
  const els = useRef(new Map<string, HTMLElement>()).current;
  const bind = (id: string) => (el: HTMLElement | null) => { if (el) els.set(id, el); else els.delete(id); };
  const [hovered, setHovered] = useState<string | undefined>();
  const [dpr, setDpr] = useState(Math.min(2, window.devicePixelRatio || 1));
  const shot = useRef<Shot | null>(null);
  const traffic = useRef(new Map<string, { at: number; dir: number }>()).current;
  useEffect(() => { document.body.style.cursor = hovered ? "pointer" : ""; }, [hovered]);

  const take = (s: Omit<Shot, "until"> & { hold: number }, force = false) => {
    const cur = shot.current;
    if (!force && !auto) return;
    if (force || !cur || now() >= cur.until || s.prio >= cur.prio) shot.current = { ...s, until: now() + s.hold };
  };
  const posOfKey = (k?: string | null): V3 | undefined => { const m = k ? state.machines[state.idToKey[k] ?? k] : undefined; return m ? positionOf(m, all) : undefined; };

  // Story beats: each new event may fire a ground shockwave and cut the camera to where it happened.
  const seen = useRef(0);
  useEffect(() => {
    const evs = state.events;
    if (evs.length < seen.current) seen.current = 0;
    const fresh = evs.slice(seen.current);
    seen.current = evs.length;
    if (fresh.length > 40) return; // joined mid-run: don't replay every beat at once
    for (const e of fresh as CityEvent[]) {
      const p = e.payload ?? {}, at = posOfKey(e.instance_id);
      switch (e.type) {
        case "machine.ready": { const q = posOfKey(p.name); if (q) pulse(q, PALETTE.mint); break; }
        case "machine.status":
          if (String(p.text).startsWith("designing") && at) take({ target: [at[0], 1.3, at[2]], pos: closeUp(at, 15, -0.6), prio: 2, hold: 6 });
          if (String(p.text).startsWith("building")) take({ target: [-3.6, 1, 2.2], pos: add([-3.6, 1, 2.2], DIR(-0.25, 0.55, 1, 21)), prio: 2, hold: 7 });
          break;
        case "warehouse.checkpoint":
          pulse(HOME.warehouse, PALETTE.amber);
          take({ target: [HOME.warehouse[0], 2.2, HOME.warehouse[2]], pos: closeUp(HOME.warehouse, 14, 0.3), prio: 3, hold: 5 });
          break;
        case "warehouse.branch": pulse(HOME.warehouse, PALETTE.coral); break;
        case "machine.forked": {
          const q = posOfKey(p.name) ?? HOME.workshop;
          pulse(HOME.workshop, p.replaces ? PALETTE.ice : PALETTE.amber);
          pulse(q, p.replaces ? PALETTE.ice : STYLE_ACCENT[p.style] ?? PALETTE.amber);
          if (p.replaces) take({ target: [(q[0] + HOME.workshop[0]) / 2, 1.2, (q[2] + HOME.workshop[2]) / 2], pos: add([q[0], 1, q[2]], DIR(0.5, 0.5, 0.8, 19)), prio: 4, hold: 7 });
          else take({ target: [-4.6, 1.2, 0.6], pos: add([-4.6, 1.2, 0.6], DIR(-0.5, 0.6, 0.9, 23)), prio: 3, hold: 6 });
          break;
        }
        case "chaos.injected": if (at) { pulse(at, PALETTE.coral); take({ target: [at[0], 1.2, at[2]], pos: closeUp(at, 11), prio: 4, hold: 5 }); } break;
        case "rival.rewound": { const q = posOfKey(p.rival) ?? at; if (q) { pulse(q, PALETTE.mint); take({ target: [q[0], 1.2, q[2]], pos: closeUp(q, 12), prio: 4, hold: 6 }); } break; }
        case "examiner.sealed": pulse(HOME.lab, PALETTE.mint); break;
        case "test.completed":
          if (p.suite === "browser") take({ target: [HOME.arcade[0], 1.4, HOME.arcade[2]], pos: closeUp(HOME.arcade, 13, -0.35), prio: 1, hold: 4 });
          else take({ target: [HOME.lab[0], 1.3, HOME.lab[2]], pos: closeUp(HOME.lab, 14, -0.5), prio: 1, hold: 4 });
          break;
        case "winner": {
          const q = posOfKey(p.rival);
          if (q) { pulse(q, PALETTE.amber); pulse(HOME.arcade, PALETTE.coral); take({ target: [q[0] + 2, 2.4, q[2] - 2], pos: add([q[0] + 2, 2.4, q[2] - 2], DIR(0.35, 0.42, 0.9, 25)), prio: 5, hold: 12 }); }
          break;
        }
      }
    }
  }, [state.events.length]);

  // Clicking a building flies the camera to it, even in free-camera mode.
  useEffect(() => {
    const m = selected ? state.machines[selected] : undefined;
    if (m) { const q = positionOf(m, all); take({ target: [q[0], 1.3, q[2]], pos: closeUp(q, 13), prio: 9, hold: auto ? 7 : 1.6 }, true); }
  }, [selected]);
  useEffect(() => {
    if (!command) return;
    const t = OVERVIEW_T;
    if (command.view === "overview") take({ target: t, pos: add(t, [18, 17.5, 21]), prio: 9, hold: 1.8 }, true);
    if (command.view === "top") take({ target: t, pos: add(t, [0.01, 36, 3]), prio: 9, hold: 1.8 }, true);
    if (command.view === "street") take({ target: [-2, 1.4, 1], pos: [-6, 2.6, 19], prio: 9, hold: 1.8 }, true);
    if (command.view === "orbit") shot.current = null;
  }, [command?.n]);

  // Conduits light up in the direction a build just travelled.
  const lastParcel = useRef(0);
  useEffect(() => {
    for (const p of state.parcels) {
      if (p.seq <= lastParcel.current) continue;
      lastParcel.current = p.seq;
      const [a, b] = [p.from, p.to].sort();
      traffic.set(`${a}|${b}`, { at: now(), dir: a === p.from ? 1 : -1 });
    }
    if (!state.parcels.length) { lastParcel.current = 0; traffic.clear(); }
  }, [state.parcels.length]);
  const routes = useMemo(() => {
    const out: { a: MachineView; b: MachineView; color: string }[] = [];
    const by = (role: string) => all.find((m) => m.role === role);
    const ws = by("workshop"), wh = by("warehouse"), lab = by("lab"), arc = by("arcade");
    if (ws && wh) out.push({ a: ws, b: wh, color: PALETTE.amber });
    if (wh && lab) out.push({ a: wh, b: lab, color: PALETTE.mint });
    if (wh && arc) out.push({ a: wh, b: arc, color: PALETTE.coral });
    for (const r of all.filter((m) => m.role === "rival")) if (wh) out.push({ a: r, b: wh, color: accentOf(r) });
    return out;
  }, [all.map((m) => m.key).join()]);

  return (
    <div className="city-3d">
      <AnchorCtx.Provider value={anchors}>
        <Canvas shadows dpr={dpr} camera={{ fov: 36, near: 0.5, far: 400, position: [18, 18, 21] }} onPointerMissed={() => onSelect(undefined)}
          gl={{ antialias: false, powerPreference: "high-performance" }}>
          <PerformanceMonitor onChange={({ factor }) => setDpr(Math.min(window.devicePixelRatio || 1, Math.round((0.65 + 1.35 * factor) * 10) / 10))} />
          <color attach="background" args={[FOG]} />
          <fog attach="fog" args={[FOG, 34, 95]} />
          <Director shot={shot} auto={auto} inset={inset} idle={state.status === "idle"} onGrab={() => { shot.current = null; if (auto) onAuto(false); }} />
          <hemisphereLight args={["#8fa8ff", "#141a33", 1.0]} />
          <directionalLight position={[12, 20, 9]} intensity={1.7} color="#cfdcff" castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004}
            shadow-camera-left={-18} shadow-camera-right={18} shadow-camera-top={18} shadow-camera-bottom={-18} shadow-camera-far={60} />
          <pointLight position={[HOME.warehouse[0], 3.5, HOME.warehouse[2]]} color={PALETTE.mint} intensity={18} distance={12} />
          <pointLight position={[HOME.arcade[0], 2.5, HOME.arcade[2] + 2.5]} color={PALETTE.coral} intensity={10} distance={9} />
          <pointLight position={[HOME.workshop[0], 2, HOME.workshop[2] + 2.6]} color={PALETTE.amber} intensity={10} distance={9} />
          <Sky />
          <Ground />
          <Skyline />
          <Motes />
          <Drones />
          <Blueprints machines={all} rivals={state.styles.length || rivals} />
          {routes.map(({ a, b, color }) => {
            const [x, y] = [a.key, b.key].sort();
            const flip = x !== a.key;
            return <Conduit key={`${a.key}|${b.key}`} from={positionOf(flip ? b : a, all)} to={positionOf(flip ? a : b, all)} color={color} activity={() => traffic.get(`${x}|${y}`)} />;
          })}
          {all.map((m) => (
            <Building key={m.key} m={m} all={all} state={state} selected={selected === m.key} hovered={hovered === m.key} onSelect={onSelect} onHover={setHovered}
              frameUrl={m.role === "arcade" ? frameUrl : undefined}
              winner={!!state.winner && (m.role === "arcade" || m.key === state.winner.rival)}
              wh={m.role === "warehouse" ? state.warehouse : undefined} />
          ))}
          {recentParcels.map((p) => {
            const a = state.machines[p.from], b = state.machines[p.to];
            if (!a || !b) return null;
            return <ParcelMesh key={p.seq} p={p} from={positionOf(a, all)} to={positionOf(b, all)} />;
          })}
          <Projector anchors={anchors} els={els} />
          <Effects bloom />
        </Canvas>
      </AnchorCtx.Provider>
      <div className="labels" aria-hidden>
        {all.map((m) => (
          <div key={m.key} ref={bind(`m:${m.key}`)} style={{ visibility: "hidden" }}>
            <div className={`tag ${selected === m.key ? "sel" : ""} ph-${m.phase} ${state.winner?.rival === m.key ? "won" : ""}`} style={{ ["--accent" as any]: accentOf(m) }}>
              <div className="tag-title"><i />{state.winner?.rival === m.key ? "★ " : ""}{titleOf(m)}</div>
              <div className="tag-status">{m.status}</div>
            </div>
          </div>
        ))}
        {Object.keys(BLUEPRINT_LABEL).map((k) => (
          <div key={k} ref={bind(`b:${k}`)} style={{ visibility: "hidden" }}><div className="tag ghost-tag">{BLUEPRINT_LABEL[k]}</div></div>
        ))}
        {recentParcels.map((p) => (
          <div key={p.seq} ref={bind(`p:${p.seq}`)} style={{ visibility: "hidden" }}><div className="parcel">{p.digest.slice(0, 7)}</div></div>
        ))}
      </div>
    </div>
  );
}
