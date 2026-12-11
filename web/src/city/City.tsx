import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrthographicCamera, RoundedBox } from "@react-three/drei";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { CityState, MachineView, Parcel, WarehouseView } from "../state";

export const PALETTE = {
  midnight: "#101827", slate: "#33445B", ivory: "#F4EBDD", amber: "#FFBC66", mint: "#69D9B0", coral: "#FF786F",
};
const STYLE_ACCENT: Record<string, string> = {
  "Neon synthwave": "#ff4fd8", "Cozy pixel arcade": "#ff9f43", "Minimal zen": "#F4EBDD", "Toxic glitch": "#a6ff00",
};

type V3 = [number, number, number];
const HOME: Record<string, V3> = { workshop: [-5.0, 0, -3.2], lab: [3.9, 0, -3.4], arcade: [6.8, 0, 3.6], warehouse: [-0.4, 0, -3.9] };

export function positionOf(m: MachineView, all: MachineView[]): V3 {
  if (m.role !== "rival") return HOME[m.role];
  // A rewind's fresh fork stands in the slot of the rival it replaced; replaced rivals leave the street.
  const order = all.filter((x) => x.role === "rival" && !x.slotKey).map((x) => x.key);
  const rivals = all.filter((x) => x.role === "rival" && !x.replacedBy)
    .sort((a, b) => order.indexOf(a.slotKey ?? a.key) - order.indexOf(b.slotKey ?? b.key));
  const i = rivals.findIndex((x) => x.key === m.key);
  const n = Math.max(rivals.length, 1);
  const span = 3.9;
  return [-4.4 + (i - (n - 1) / 2) * span, 0, 4.2];
}

function windowLevel(m: MachineView, t: number) {
  switch (m.phase) {
    case "booting": return 0.25 + 0.35 * (Math.sin(t * 18) > 0.2 ? 1 : 0);
    case "ready": return 0.9;
    case "working": return 1.3 + 0.5 * Math.sin(t * 5);
    case "done": return 1.0;
    case "parked": return 0.35;
    case "failed": return 1.2;
    case "retired": return 0.06;
    default: return 0.04;
  }
}

function Windows({ m, w, h, cols, rows, z, color }: { m: MachineView; w: number; h: number; cols: number; rows: number; z: number; color: string }) {
  const mats = useRef<THREE.MeshStandardMaterial[]>([]);
  const seeds = useMemo(() => Array.from({ length: cols * rows }, (_, i) => (i * 7919) % 13 / 13), [cols, rows]);
  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    const level = windowLevel(m, t);
    const c = m.phase === "failed" ? PALETTE.coral : color;
    mats.current.forEach((mat, i) => {
      if (!mat) return;
      const lit = m.phase === "booting" ? (seeds[i] < (t * 1.5) % 1 ? 1 : 0.1) : 1;
      mat.emissive.set(c);
      mat.emissiveIntensity = level * lit * (0.75 + 0.25 * seeds[i]);
    });
  });
  const gw = w / cols, gh = h / rows;
  return (
    <group position={[0, 0, z]}>
      {seeds.map((_, i) => {
        const cx = (i % cols) - (cols - 1) / 2, cy = Math.floor(i / cols) - (rows - 1) / 2;
        return (
          <mesh key={i} position={[cx * gw, cy * gh, 0.001]}>
            <planeGeometry args={[gw * 0.62, gh * 0.55]} />
            <meshStandardMaterial ref={(r) => { if (r) mats.current[i] = r; }} color="#0d1320" emissive={color} emissiveIntensity={0} />
          </mesh>
        );
      })}
    </group>
  );
}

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
      a.getWorldPosition(v).project(camera);
      el.style.visibility = "visible";
      el.style.transform = `translate(-50%, -50%) translate(${((v.x + 1) / 2) * size.width}px, ${((1 - v.y) / 2) * size.height}px)`;
    }
  });
  return null;
}
function titleOf(m: MachineView) {
  return m.role === "rival" ? `${m.rewound ? "⏪ " : ""}${m.style ?? m.key}` : m.role === "lab" ? "Test Lab" : m.role === "arcade" ? "Arcade"
    : m.role === "warehouse" ? "Warehouse · Archil disk" : "Workshop";
}
const labelY = (m: MachineView) => (m.role === "rival" ? 3.3 : m.role === "lab" ? 3.2 : m.role === "warehouse" ? 3.0 : 3.4);

function useSpawn(m: MachineView, target: V3, from?: V3) {
  const g = useRef<THREE.Group>(null);
  const born = useRef<number | null>(null);
  useFrame(({ clock }) => {
    if (!g.current) return;
    born.current ??= clock.getElapsedTime();
    const k = Math.min(1, (clock.getElapsedTime() - born.current) / 1.3);
    const e = 1 - Math.pow(1 - k, 3);
    const a = from ?? target;
    g.current.position.set(a[0] + (target[0] - a[0]) * e, Math.sin(k * Math.PI) * 1.2, a[2] + (target[2] - a[2]) * e);
    const s = from ? 0.5 + 0.5 * e : 1;
    g.current.scale.setScalar(m.role === "rival" ? s : 1);
  });
  return g;
}

function Building({ m, all, selected, onSelect, frameUrl, winner, wh }: {
  m: MachineView; all: MachineView[]; selected: boolean; onSelect: (k: string) => void; frameUrl?: string; winner: boolean; wh?: WarehouseView;
}) {
  const pos = positionOf(m, all);
  const parent = m.forkedFrom ? all.find((x) => x.key === m.forkedFrom) : undefined;
  const g = useSpawn(m, pos, parent ? positionOf(parent, all) : undefined);
  const [hover, setHover] = useState(false);
  const accent = m.style ? STYLE_ACCENT[m.style] ?? PALETTE.amber : PALETTE.amber;
  const dim = m.phase === "retired" && !winner ? 0.55 : 1;
  const body = new THREE.Color(m.role === "lab" ? "#cfd6df" : m.role === "arcade" ? "#1b2438" : "#55698c").multiplyScalar(dim);
  const handlers = {
    onClick: (e: any) => { e.stopPropagation(); onSelect(m.key); },
    onPointerOver: (e: any) => { e.stopPropagation(); setHover(true); document.body.style.cursor = "pointer"; },
    onPointerOut: () => { setHover(false); document.body.style.cursor = ""; },
  };
  const outline = selected || hover;

  return (
    <group ref={g} {...handlers}>
      {m.role === "workshop" && (
        <>
          <RoundedBox args={[3.4, 2.0, 2.6]} radius={0.06} position={[0, 1.0, 0]} castShadow>
            <meshStandardMaterial color={body} roughness={0.85} />
          </RoundedBox>
          {[-1.1, 0, 1.1].map((x) => (
            <mesh key={x} position={[x, 2.32, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
              <cylinderGeometry args={[0.62, 0.62, 2.6, 3, 1]} />
              <meshStandardMaterial color={new THREE.Color("#6d82a8").multiplyScalar(dim)} roughness={0.7} />
            </mesh>
          ))}
          <Windows m={m} w={3.0} h={1.4} cols={6} rows={2} z={1.31} color={PALETTE.amber} />
          <mesh position={[0, 0.55, 1.31]}><planeGeometry args={[0.9, 1.1]} /><meshStandardMaterial color="#2a3448" /></mesh>
        </>
      )}
      {m.role === "rival" && (
        <>
          <RoundedBox args={[2.6, 1.6, 2.1]} radius={0.06} position={[0, 0.8, 0]} castShadow>
            <meshStandardMaterial color={body} roughness={0.85} />
          </RoundedBox>
          {[-0.65, 0.65].map((x) => (
            <mesh key={x} position={[x, 1.86, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
              <cylinderGeometry args={[0.48, 0.48, 2.1, 3, 1]} />
              <meshStandardMaterial color={new THREE.Color("#6d82a8").multiplyScalar(dim)} />
            </mesh>
          ))}
          <mesh position={[0, 2.55, 0]}>
            <boxGeometry args={[1.6, 0.34, 0.08]} />
            <meshStandardMaterial color="#0b0f1a" emissive={accent} emissiveIntensity={winner ? 2.2 : m.phase === "retired" ? 0.1 : 0.9} />
          </mesh>
          <Windows m={m} w={2.2} h={1.1} cols={4} rows={2} z={1.06} color={accent} />
        </>
      )}
      {m.role === "lab" && <Lab m={m} all={all} body={body} selected={selected} />}
      {m.role === "arcade" && <Arcade m={m} body={body} selected={selected} frameUrl={frameUrl} winner={winner} />}
      {m.role === "warehouse" && wh && <WarehouseSilo m={m} wh={wh} />}
      <Anchor id={`m:${m.key}`} y={labelY(m)} />
      {outline && (
        <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[2.0, 2.18, 48]} />
          <meshBasicMaterial color={selected ? PALETTE.amber : PALETTE.ivory} transparent opacity={0.8} />
        </mesh>
      )}
    </group>
  );
}

/** The warehouse: a stack of disk platters. Rings pulse on writes, a shockwave marks each checkpoint,
 *  and every branch appears as a small satellite disk (coral when it was used to rewind a rival). */
function WarehouseSilo({ m, wh }: { m: MachineView; wh: WarehouseView }) {
  const rings = useRef<THREE.MeshStandardMaterial[]>([]);
  const wave = useRef<THREE.Mesh>(null);
  const waveStart = useRef<number | null>(null);
  const seenCp = useRef(0);
  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    const busy = m.phase === "working";
    rings.current.forEach((mat, i) => { if (mat) mat.emissiveIntensity = (busy ? 1.6 : 0.8) + (busy ? 0.8 * Math.sin(t * 6 + i) : 0.2 * Math.sin(t * 1.5 + i)); });
    if (wh.checkpoints.length > seenCp.current) { seenCp.current = wh.checkpoints.length; waveStart.current = t; }
    if (wave.current) {
      const k = waveStart.current === null ? 1 : (t - waveStart.current) / 1.4;
      wave.current.visible = k < 1;
      wave.current.scale.setScalar(1 + k * 3.5);
      (wave.current.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.8 * (1 - k));
    }
  });
  const dim = m.phase === "done" ? 0.75 : 1;
  return (
    <group>
      <mesh position={[0, 0.15, 0]} castShadow><cylinderGeometry args={[1.45, 1.55, 0.3, 40]} /><meshStandardMaterial color="#2b3a58" /></mesh>
      {[0, 1, 2, 3].map((i) => (
        <group key={i} position={[0, 0.55 + i * 0.5, 0]}>
          <mesh castShadow><cylinderGeometry args={[1.2, 1.2, 0.34, 40]} /><meshStandardMaterial color={new THREE.Color("#8fa3c4").multiplyScalar(dim)} metalness={0.4} roughness={0.35} /></mesh>
          <mesh position={[0, 0.18, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.55, 1.18, 40]} />
            <meshStandardMaterial ref={(r) => { if (r) rings.current[i] = r; }} color="#0d1626" emissive={PALETTE.mint} emissiveIntensity={0.8} side={THREE.DoubleSide} />
          </mesh>
        </group>
      ))}
      <mesh position={[0, 2.5, 0]}><cylinderGeometry args={[0.18, 0.18, 0.4, 16]} /><meshStandardMaterial color={PALETTE.amber} emissive={PALETTE.amber} emissiveIntensity={1.2} /></mesh>
      <mesh ref={wave} position={[0, 0.06, 0]} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <ringGeometry args={[1.5, 1.62, 64]} />
        <meshBasicMaterial color={PALETTE.amber} transparent opacity={0} />
      </mesh>
      {wh.branches.map((b, i) => {
        const a = -0.9 + i * 0.9;
        const rewind = b.name.startsWith("rewind");
        return (
          <group key={b.name} position={[Math.cos(a) * 2.1, 0, Math.sin(a) * 2.1 + 0.3]}>
            <mesh position={[0, 0.25, 0]} castShadow><cylinderGeometry args={[0.38, 0.38, 0.5, 24]} /><meshStandardMaterial color="#8fa3c4" /></mesh>
            <mesh position={[0, 0.51, 0]} rotation={[-Math.PI / 2, 0, 0]}><circleGeometry args={[0.34, 24]} /><meshStandardMaterial color="#111" emissive={rewind ? PALETTE.coral : PALETTE.amber} emissiveIntensity={1.8} /></mesh>
          </group>
        );
      })}
    </group>
  );
}

function Lab({ m, all, body, selected }: { m: MachineView; all: MachineView[]; body: THREE.Color; selected: boolean }) {
  void all;
  return (
    <>
      <RoundedBox args={[3.2, 1.7, 2.6]} radius={0.05} position={[0, 0.85, 0]} castShadow>
        <meshStandardMaterial color={body} roughness={0.5} />
      </RoundedBox>
      <mesh position={[0, 1.75, 0]}><boxGeometry args={[3.35, 0.1, 2.75]} /><meshStandardMaterial color="#9aa5b4" /></mesh>
      <Windows m={m} w={2.8} h={1.0} cols={7} rows={2} z={1.31} color={PALETTE.mint} />
    </>
  );
}

export function LabLamps({ state, m, all }: { state: CityState; m: MachineView; all: MachineView[] }) {
  const pos = positionOf(m, all);
  const rivals = all.filter((x) => x.role === "rival");
  return (
    <group position={[pos[0], 0, pos[2]]}>
      {rivals.map((r, i) => {
        const ts = state.tests.filter((t) => t.rival === r.key && t.suite !== "browser");
        const failed = ts.some((t) => t.status !== "passed");
        const color = ts.length === 0 ? "#3a4456" : failed ? PALETTE.coral : PALETTE.mint;
        const x = (i - (rivals.length - 1) / 2) * 0.8;
        return (
          <mesh key={r.key} position={[x, 2.05, 0.6]}>
            <sphereGeometry args={[0.22, 20, 16]} />
            <meshStandardMaterial color={color} emissive={color} emissiveIntensity={ts.length ? 2.2 : 0.1} />
          </mesh>
        );
      })}
    </group>
  );
}

function Arcade({ m, body, selected, frameUrl, winner }: { m: MachineView; body: THREE.Color; selected: boolean; frameUrl?: string; winner: boolean }) {
  const [tex, setTex] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    if (!frameUrl) return;
    let alive = true;
    new THREE.TextureLoader().load(frameUrl, (t) => { t.colorSpace = THREE.SRGBColorSpace; if (alive) setTex(t); });
    return () => { alive = false; };
  }, [frameUrl]);
  const marquee = useRef<THREE.MeshStandardMaterial>(null);
  useFrame(({ clock }) => {
    if (marquee.current) marquee.current.emissiveIntensity = winner ? 2.4 + Math.sin(clock.getElapsedTime() * 6) * 0.8 : m.phase === "retired" ? 0.1 : 0.35;
  });
  return (
    <>
      <RoundedBox args={[3.2, 2.2, 2.6]} radius={0.12} position={[0, 1.1, 0]} castShadow>
        <meshStandardMaterial color={body} roughness={0.25} metalness={0.3} />
      </RoundedBox>
      <mesh position={[0, 1.05, 1.31]}>
        <planeGeometry args={[2.3, 1.45]} />
        {tex ? <meshBasicMaterial map={tex} toneMapped={false} /> : <meshStandardMaterial color="#05070d" emissive="#1a2a55" emissiveIntensity={m.phase === "working" ? 0.6 : 0.15} />}
      </mesh>
      <mesh position={[0, 2.45, 1.0]}>
        <boxGeometry args={[2.8, 0.42, 0.16]} />
        <meshStandardMaterial ref={marquee} color="#1a0f1a" emissive={PALETTE.coral} emissiveIntensity={0.35} />
      </mesh>
      {[-1.4, -0.7, 0, 0.7, 1.4].map((x, i) => (
        <mesh key={x} position={[x, 2.05, 1.45]} rotation={[0.5, 0, 0]}>
          <boxGeometry args={[0.7, 0.04, 0.5]} />
          <meshStandardMaterial color={i % 2 ? PALETTE.ivory : PALETTE.coral} />
        </mesh>
      ))}
    </>
  );
}

function ParcelMesh({ p, from, to }: { p: Parcel; from: V3; to: V3 }) {
  const ref = useRef<THREE.Group>(null);
  const start = useRef<number | null>(null);
  const [gone, setGone] = useState(false);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    start.current ??= clock.getElapsedTime();
    const k = (clock.getElapsedTime() - start.current) / 1.6;
    if (k >= 1) { if (!gone) setGone(true); return; }
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    ref.current.position.set(from[0] + (to[0] - from[0]) * e, 1.2 + Math.sin(e * Math.PI) * 3.2, from[2] + (to[2] - from[2]) * e);
    ref.current.rotation.y = k * 6;
  });
  if (gone) return null;
  return (
    <group ref={ref}>
      <mesh castShadow>
        <boxGeometry args={[0.5, 0.36, 0.5]} />
        <meshStandardMaterial color={PALETTE.amber} emissive={PALETTE.amber} emissiveIntensity={1.4} />
      </mesh>
      <Anchor id={`p:${p.seq}`} y={0.5} />
    </group>
  );
}

function Ground() {
  return (
    <group>
      <RoundedBox args={[24, 0.5, 17]} radius={0.15} position={[0, -0.25, 0.2]} receiveShadow>
        <meshStandardMaterial color="#2a3754" roughness={0.95} />
      </RoundedBox>
      <mesh position={[0, 0.005, 0.2]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[22.6, 15.6]} />
        <meshStandardMaterial color="#34436a" roughness={1} />
      </mesh>
      {/* plaza roads */}
      <mesh position={[0, 0.01, 0.5]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[22.6, 1.4]} /><meshStandardMaterial color="#222d47" /></mesh>
      {Array.from({ length: 9 }, (_, i) => (
        <mesh key={i} position={[-9 + i * 2.25, 0.015, 0.5]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.9, 0.1]} /><meshStandardMaterial color={PALETTE.ivory} emissive={PALETTE.ivory} emissiveIntensity={0.15} />
        </mesh>
      ))}
      {/* street lamps */}
      {[[-9.5, 6.5], [-1, 6.5], [9.5, 6.5], [-9.5, -5.5], [9.5, -5.5], [0, -5.8]].map(([x, z]) => (
        <group key={`${x}${z}`} position={[x, 0, z]}>
          <mesh position={[0, 0.8, 0]}><cylinderGeometry args={[0.04, 0.05, 1.6]} /><meshStandardMaterial color="#5a6478" /></mesh>
          <mesh position={[0, 1.65, 0]}><sphereGeometry args={[0.13, 12, 12]} /><meshStandardMaterial color={PALETTE.amber} emissive={PALETTE.amber} emissiveIntensity={2} /></mesh>
        </group>
      ))}
      {/* trees */}
      {[[-10, 1.6], [10.2, 0.6], [-2.2, -6.2], [1.5, 6.8], [10, -2.2]].map(([x, z], i) => (
        <group key={i} position={[x, 0, z]}>
          <mesh position={[0, 0.3, 0]}><cylinderGeometry args={[0.07, 0.09, 0.6]} /><meshStandardMaterial color="#4b3b33" /></mesh>
          <mesh position={[0, 0.95, 0]} castShadow><coneGeometry args={[0.5, 1.2, 7]} /><meshStandardMaterial color="#2f5e57" /></mesh>
        </group>
      ))}
    </group>
  );
}

function Fit() {
  const { camera, size } = useThree();
  useEffect(() => {
    const cam = camera as THREE.OrthographicCamera;
    cam.zoom = Math.min(size.width / 25, size.height / 19);
    cam.updateProjectionMatrix();
  }, [camera, size]);
  return null;
}

export function City({ state, selected, onSelect }: { state: CityState; selected?: string; onSelect: (k?: string) => void }) {
  const everyone = Object.values(state.machines);
  const all = everyone.filter((m) => !m.replacedBy);
  const byKey = (k: string) => state.machines[k];
  const recentParcels = state.parcels.filter((p) => state.now - p.at < 2500 || state.parcels.length - state.parcels.indexOf(p) <= 1);
  const winnerFrame = state.winner && state.frames.filter((f) => f.digest === state.winner!.digest).at(-1);
  const frameUrl = (winnerFrame ?? state.frames.at(-1))?.url;
  const lab = all.find((m) => m.role === "lab");
  const anchors = useMemo<Anchors>(() => new Map(), []);
  const els = useRef(new Map<string, HTMLElement>()).current;
  const bind = (id: string) => (el: HTMLElement | null) => { if (el) els.set(id, el); else els.delete(id); };

  return (
    <div className="city-3d">
    <AnchorCtx.Provider value={anchors}>
    <Canvas shadows dpr={[1, 2]} onPointerMissed={() => onSelect(undefined)} gl={{ antialias: true }}>
      <color attach="background" args={[PALETTE.midnight]} />
      <OrthographicCamera makeDefault position={[16, 15, 16]} zoom={40} near={-100} far={200} onUpdate={(c) => c.lookAt(0, 0, 0.6)} />
      <Fit />
      <hemisphereLight args={["#9fb3ff", "#1a2240", 1.5]} />
      <ambientLight intensity={0.35} color="#c9d4ff" />
      <directionalLight position={[10, 16, 7]} intensity={1.9} color="#dfe6ff" castShadow shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-16} shadow-camera-right={16} shadow-camera-top={16} shadow-camera-bottom={-16} />
      <Ground />
      {all.map((m) => (
        <Building key={m.key} m={m} all={all} selected={selected === m.key} onSelect={onSelect}
          frameUrl={m.role === "arcade" ? frameUrl : undefined}
          winner={!!state.winner && (m.role === "arcade" || m.key === state.winner.rival)}
          wh={m.role === "warehouse" ? state.warehouse : undefined} />
      ))}
      {lab && <LabLamps state={state} m={lab} all={all} />}
      {recentParcels.map((p) => {
        const a = byKey(p.from), b = byKey(p.to);
        if (!a || !b) return null;
        return <ParcelMesh key={p.seq} p={p} from={positionOf(a, all)} to={positionOf(b, all)} />;
      })}
      <Projector anchors={anchors} els={els} />
    </Canvas>
    </AnchorCtx.Provider>
    <div className="labels" aria-hidden>
      {all.map((m) => (
        <div key={m.key} ref={bind(`m:${m.key}`)} style={{ visibility: "hidden" }}>
          <div className={`tag ${selected === m.key ? "sel" : ""} ph-${m.phase}`}>
            <div className="tag-title">{titleOf(m)}</div>
            <div className="tag-status">{m.status}</div>
          </div>
        </div>
      ))}
      {recentParcels.map((p) => (
        <div key={p.seq} ref={bind(`p:${p.seq}`)} style={{ visibility: "hidden" }}><div className="parcel">{p.digest.slice(0, 7)}</div></div>
      ))}
    </div>
    </div>
  );
}
