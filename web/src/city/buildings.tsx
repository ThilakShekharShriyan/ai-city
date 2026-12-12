// Every building is one Archil microVM. The geometry is procedural and each part reacts to the VM's phase.
import { useFrame } from "@react-three/fiber";
import { RoundedBox } from "@react-three/drei";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { CityState, MachineView, WarehouseView } from "../state";
import { Confetti, Dome, Pillar, Sparks } from "./fx";
import { PALETTE, STYLE_ACCENT, clamp01, now } from "./layout";

function windowLevel(m: MachineView, t: number) {
  switch (m.phase) {
    case "booting": return 0.5 + 0.9 * (Math.sin(t * 18) > 0.2 ? 1 : 0);
    case "ready": return 1.1;
    case "working": return 1.9 + 0.8 * Math.sin(t * 5);
    case "done": return 1.25;
    case "parked": return 0.7;
    case "failed": return 2.0 + Math.sin(t * 30);
    case "retired": return 0.1;
    default: return 0.05;
  }
}

/** One wall of windows, drawn as a single instanced mesh; brightness follows the VM's phase. */
function WindowWall({ m, w, h, cols, rows, color, position, rotY = 0, winner }: {
  m: MachineView; w: number; h: number; cols: number; rows: number; color: string; position: [number, number, number]; rotY?: number; winner?: boolean;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const n = cols * rows, gw = w / cols, gh = h / rows;
  const seeds = useMemo(() => Array.from({ length: n }, (_, i) => ((i * 7919 + cols * 31) % 13) / 13), [n, cols]);
  const c = useMemo(() => new THREE.Color(), []);
  useLayoutEffect(() => {
    const o = new THREE.Object3D();
    for (let i = 0; i < n; i++) {
      o.position.set(((i % cols) - (cols - 1) / 2) * gw, (Math.floor(i / cols) - (rows - 1) / 2) * gh, 0);
      o.updateMatrix();
      ref.current!.setMatrixAt(i, o.matrix);
      ref.current!.setColorAt(i, c.set("#000"));
    }
    ref.current!.instanceMatrix.needsUpdate = true;
  }, [n, cols, rows, gw, gh]);
  useFrame(() => {
    const mesh = ref.current; if (!mesh) return;
    const t = now(), level = winner && m.phase === "retired" ? 1.2 : windowLevel(m, t);
    const base = m.phase === "failed" ? PALETTE.coral : m.phase === "parked" ? PALETTE.ice : color;
    for (let i = 0; i < n; i++) {
      const lit = m.phase === "booting" ? (seeds[i] < (t * 1.5) % 1 ? 1 : 0.08)
        : m.phase === "working" ? (Math.sin(t * (2 + seeds[i] * 5) + seeds[i] * 30) > -0.5 ? 1 : 0.25) : seeds[i] > 0.15 ? 1 : 0.2;
      mesh.setColorAt(i, c.set(base).multiplyScalar(level * lit * (0.7 + 0.3 * seeds[i])));
    }
    mesh.instanceColor!.needsUpdate = true;
  });
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, n]} position={position} rotation={[0, rotY, 0]}>
      <planeGeometry args={[gw * 0.62, gh * 0.56]} />
      <meshBasicMaterial />
    </instancedMesh>
  );
}

/** Windows on all four faces of a box, so the building reads from every camera angle. */
function WindowsAround({ m, w, d, h, y, cols, colsSide, rows, color, winner, skipFront }: {
  m: MachineView; w: number; d: number; h: number; y: number; cols: number; colsSide: number; rows: number; color: string; winner?: boolean; skipFront?: boolean;
}) {
  const e = 0.012;
  return (
    <>
      {!skipFront && <WindowWall m={m} w={w} h={h} cols={cols} rows={rows} color={color} winner={winner} position={[0, y, d / 2 + e]} />}
      <WindowWall m={m} w={w} h={h} cols={cols} rows={rows} color={color} winner={winner} position={[0, y, -d / 2 - e]} rotY={Math.PI} />
      <WindowWall m={m} w={d} h={h} cols={colsSide} rows={rows} color={color} winner={winner} position={[w / 2 + e, y, 0]} rotY={Math.PI / 2} />
      <WindowWall m={m} w={d} h={h} cols={colsSide} rows={rows} color={color} winner={winner} position={[-w / 2 - e, y, 0]} rotY={-Math.PI / 2} />
    </>
  );
}

const glow = (c: string, k: number) => new THREE.Color(c).multiplyScalar(k);
function Plinth({ w, d, color = "#141d33" }: { w: number; d: number; color?: string }) {
  return (
    <>
      <mesh position={[0, 0.09, 0]} castShadow receiveShadow><boxGeometry args={[w, 0.18, d]} /><meshStandardMaterial color={color} roughness={0.8} metalness={0.2} /></mesh>
      <mesh position={[0, 0.185, 0]}><boxGeometry args={[w * 0.985, 0.012, d * 0.985]} /><meshBasicMaterial color={glow("#2a6fb0", 0.9)} /></mesh>
    </>
  );
}
/** Blinking aircraft-warning light on a mast. */
function Beacon({ position, height = 0.9, color = PALETTE.coral, on = true }: { position: [number, number, number]; height?: number; color?: string; on?: boolean }) {
  const mat = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(() => { if (mat.current) mat.current.color.set(color).multiplyScalar(on ? (Math.sin(now() * 3 + position[0]) > 0.3 ? 5 : 0.4) : 0.15); });
  return (
    <group position={position}>
      <mesh position={[0, height / 2, 0]}><cylinderGeometry args={[0.018, 0.03, height, 6]} /><meshStandardMaterial color="#8090aa" metalness={0.7} roughness={0.3} /></mesh>
      <mesh position={[0, height + 0.04, 0]}><sphereGeometry args={[0.06, 10, 8]} /><meshBasicMaterial ref={mat} /></mesh>
    </group>
  );
}

export function Workshop({ m, dim }: { m: MachineView; dim: number }) {
  const gear = useRef<THREE.Group>(null);
  const smoke = useRef<(THREE.Mesh | null)[]>([]);
  const door = useRef<THREE.MeshBasicMaterial>(null);
  const working = m.phase === "working", parked = m.phase === "parked";
  useFrame((_, dt) => {
    const t = now();
    if (gear.current && working) gear.current.rotation.z += dt * 1.6;
    if (door.current) door.current.color.set(parked ? PALETTE.ice : PALETTE.amber).multiplyScalar(m.phase === "retired" ? 0.1 : working ? 2.2 + Math.sin(t * 6) : 1.1);
    smoke.current.forEach((s, i) => {
      if (!s) return;
      const k = (t * 0.35 + i / 6) % 1;
      s.visible = working;
      s.position.set((i % 2 ? 0.5 : -0.5) + Math.sin(k * 5 + i) * 0.15, 3.35 + k * 2.4, -0.8);
      s.scale.setScalar(0.12 + k * 0.4);
      (s.material as THREE.MeshBasicMaterial).opacity = 0.35 * (1 - k);
    });
  });
  const wall = new THREE.Color(parked ? "#5f86ad" : "#5b6f96").multiplyScalar(dim);
  return (
    <>
      <Plinth w={4.3} d={3.5} />
      <RoundedBox args={[3.8, 1.9, 3.0]} radius={0.06} position={[0, 1.13, 0]} castShadow receiveShadow>
        <meshStandardMaterial color={wall} roughness={0.7} metalness={0.15} />
      </RoundedBox>
      {[-1.25, 0, 1.25].map((x) => (
        <mesh key={x} position={[x, 2.38, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.66, 0.66, 3.0, 3, 1]} />
          <meshStandardMaterial color={new THREE.Color("#7389b3").multiplyScalar(dim)} roughness={0.55} metalness={0.3} />
        </mesh>
      ))}
      {[-0.5, 0.5].map((x) => (
        <mesh key={x} position={[x, 2.75, -0.8]} castShadow><cylinderGeometry args={[0.16, 0.2, 1.3, 12]} /><meshStandardMaterial color="#3a4763" roughness={0.6} /></mesh>
      ))}
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <mesh key={i} ref={(s) => { smoke.current[i] = s; }} visible={false}><sphereGeometry args={[1, 10, 8]} /><meshBasicMaterial color="#b9c6de" transparent opacity={0.3} depthWrite={false} /></mesh>
      ))}
      <WindowsAround m={m} w={3.5} d={2.7} h={0.9} y={1.5} cols={8} colsSide={6} rows={2} color={PALETTE.amber} skipFront />
      <WindowWall m={m} w={3.5} h={0.42} cols={8} rows={1} color={PALETTE.amber} position={[0, 1.75, 1.512]} />
      {/* roller door: the foundation leaves through here */}
      <mesh position={[0, 0.78, 1.512]}><planeGeometry args={[1.5, 1.15]} /><meshBasicMaterial ref={door} /></mesh>
      {[0.42, 0.7, 0.98, 1.26].map((y) => <mesh key={y} position={[0, y, 1.518]}><planeGeometry args={[1.5, 0.03]} /><meshBasicMaterial color="#141d33" /></mesh>)}
      <group ref={gear} position={[1.92, 1.25, 0.4]} rotation={[0, Math.PI / 2, 0]}>
        <mesh><torusGeometry args={[0.42, 0.09, 8, 10]} /><meshStandardMaterial color="#c9a063" metalness={0.8} roughness={0.3} /></mesh>
        {[0, 1, 2, 3].map((i) => <mesh key={i} rotation={[0, 0, (i * Math.PI) / 4]}><boxGeometry args={[0.95, 0.07, 0.07]} /><meshStandardMaterial color="#c9a063" metalness={0.8} roughness={0.3} /></mesh>)}
      </group>
      <Beacon position={[1.6, 3.0, -1.1]} on={m.phase !== "retired"} color={parked ? PALETTE.ice : PALETTE.coral} />
      <Sparks active={working} color={PALETTE.amber} y={2.9} spread={1.6} />
      {parked && <Dome color={PALETTE.ice} radius={3.1} squash={1.18} />}
    </>
  );
}

/** Roof decoration: each rival's style gets its own silhouette. */
function RoofProp({ style, accent, m }: { style?: string; accent: string; m: MachineView }) {
  const g = useRef<THREE.Group>(null);
  const live = m.phase !== "retired" && m.phase !== "failed";
  useFrame((_, dt) => { if (g.current && live) g.current.rotation.y += dt * (m.phase === "working" ? 1.8 : 0.5); });
  const k = live ? 2.4 : 0.15;
  if (style === "Neon synthwave") return (
    <group ref={g} position={[0, 2.25, 0]}>
      <mesh rotation={[Math.PI / 2.6, 0, 0]}><torusGeometry args={[0.5, 0.045, 8, 32]} /><meshBasicMaterial color={glow(accent, k)} /></mesh>
      <mesh rotation={[-Math.PI / 2.6, 0, 0]}><torusGeometry args={[0.34, 0.035, 8, 28]} /><meshBasicMaterial color={glow("#4fd8ff", k)} /></mesh>
    </group>
  );
  if (style === "Cozy pixel arcade") return (
    <group position={[0, 1.83, 0]}>
      <mesh rotation={[0, Math.PI / 4, 0]} position={[0, 0.32, 0]} castShadow><coneGeometry args={[1.25, 0.7, 4]} /><meshStandardMaterial color="#8a4b32" roughness={0.8} /></mesh>
      <mesh position={[0.55, 0.5, 0.2]} castShadow><boxGeometry args={[0.24, 0.55, 0.24]} /><meshStandardMaterial color="#5b3a2c" /></mesh>
      <mesh position={[0.55, 0.8, 0.2]}><boxGeometry args={[0.16, 0.05, 0.16]} /><meshBasicMaterial color={glow(accent, k)} /></mesh>
    </group>
  );
  if (style === "Minimal zen") return (
    <group position={[0, 1.83, 0]}>
      <mesh position={[0, 0.38, 0]} castShadow><sphereGeometry args={[0.36, 24, 18]} /><meshStandardMaterial color="#dfe7f2" roughness={0.25} metalness={0.1} emissive={accent} emissiveIntensity={live ? 0.35 : 0} /></mesh>
      <group ref={g}><mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.38, 0]}><torusGeometry args={[0.62, 0.02, 6, 40]} /><meshBasicMaterial color={glow(accent, k * 0.8)} /></mesh></group>
    </group>
  );
  return (
    <group position={[0, 1.83, 0]}>
      {[[-0.5, 0.1], [0.45, -0.25], [0, 0.4]].map(([x, z], i) => (
        <group key={i} position={[x, 0.3, z]} rotation={[0.12 * (i - 1), 0, 0.14 * (1 - i)]}>
          <mesh castShadow><cylinderGeometry args={[0.2, 0.2, 0.6, 12]} /><meshStandardMaterial color="#2b3324" metalness={0.6} roughness={0.4} /></mesh>
          <mesh position={[0, 0.31, 0]}><cylinderGeometry args={[0.16, 0.16, 0.03, 12]} /><meshBasicMaterial color={glow(accent, k)} /></mesh>
        </group>
      ))}
    </group>
  );
}

export function Rival({ m, dim, winner }: { m: MachineView; dim: number; winner: boolean }) {
  const accent = STYLE_ACCENT[m.style ?? ""] ?? PALETTE.amber;
  const shake = useRef<THREE.Group>(null);
  const sign = useRef<THREE.MeshBasicMaterial[]>([]);
  const star = useRef<THREE.Mesh>(null);
  const broken = m.phase === "failed" || (m.chaos && !m.rewound);
  useFrame(() => {
    const t = now();
    if (shake.current) shake.current.position.x = broken ? Math.sin(t * 47) * 0.035 * (Math.sin(t * 3) > 0 ? 1 : 0) : 0;
    const level = winner ? 3.2 + Math.sin(t * 6) : m.phase === "retired" ? 0.12 : broken ? (Math.sin(t * 23) > 0.2 ? 2.4 : 0.2) : m.phase === "working" ? 2.0 + 0.5 * Math.sin(t * 4) : 1.3;
    sign.current.forEach((s) => s?.color.set(broken ? PALETTE.coral : accent).multiplyScalar(level));
    if (star.current) { star.current.rotation.y = t * 1.5; star.current.position.y = 3.6 + Math.sin(t * 2) * 0.15; }
  });
  const wall = new THREE.Color("#4e607f").lerp(new THREE.Color(accent), 0.1).multiplyScalar(dim);
  return (
    <group ref={shake}>
      <Plinth w={2.9} d={2.5} />
      <RoundedBox args={[2.5, 1.5, 2.1]} radius={0.06} position={[0, 0.93, 0]} castShadow receiveShadow>
        <meshStandardMaterial color={wall} roughness={0.7} metalness={0.15} />
      </RoundedBox>
      <mesh position={[0, 1.74, 0]} castShadow><boxGeometry args={[2.66, 0.14, 2.26]} /><meshStandardMaterial color={new THREE.Color("#27324b").multiplyScalar(dim)} roughness={0.6} metalness={0.3} /></mesh>
      <mesh position={[0, 1.665, 0]}><boxGeometry args={[2.68, 0.03, 2.28]} /><meshBasicMaterial ref={(r) => { if (r) sign.current[0] = r; }} /></mesh>
      {[1, -1].map((s) => (
        <mesh key={s} position={[0, 1.36, s * 1.07]}><boxGeometry args={[1.5, 0.26, 0.06]} /><meshBasicMaterial ref={(r) => { if (r) sign.current[s === 1 ? 1 : 2] = r; }} /></mesh>
      ))}
      <mesh position={[0, 0.5, 1.062]}><planeGeometry args={[0.5, 0.64]} /><meshStandardMaterial color="#141d33" /></mesh>
      <WindowsAround m={m} w={2.2} d={1.8} h={0.62} y={0.78} cols={5} colsSide={4} rows={2} color={accent} winner={winner} />
      <RoofProp style={m.style} accent={accent} m={m} />
      <Sparks active={m.phase === "working"} color={accent} y={2.0} />
      {winner && (
        <>
          <Pillar color={accent} height={16} radius={1.3} strength={0.55} />
          <mesh ref={star} position={[0, 3.6, 0]}><octahedronGeometry args={[0.32, 0]} /><meshBasicMaterial color={glow(PALETTE.amber, 4)} /></mesh>
          <Confetti y={6.5} />
        </>
      )}
    </group>
  );
}

export function Lab({ m, dim, state, rivals }: { m: MachineView; dim: number; state: CityState; rivals: MachineView[] }) {
  const scan = useRef<THREE.Mesh>(null);
  const dish = useRef<THREE.Group>(null);
  const working = m.phase === "working";
  useFrame((_, dt) => {
    const t = now();
    if (scan.current) {
      scan.current.visible = working;
      scan.current.position.y = 0.35 + (0.5 + 0.5 * Math.sin(t * 2.4)) * 1.5;
    }
    if (dish.current) dish.current.rotation.y += dt * (working ? 1.4 : 0.25);
  });
  return (
    <>
      <Plinth w={3.8} d={3.2} />
      <RoundedBox args={[3.3, 1.75, 2.7]} radius={0.08} position={[0, 1.06, 0]} castShadow receiveShadow>
        <meshStandardMaterial color={new THREE.Color("#c9d2de").multiplyScalar(dim)} roughness={0.35} metalness={0.2} />
      </RoundedBox>
      <mesh position={[0, 1.98, 0]} castShadow><boxGeometry args={[3.5, 0.12, 2.9]} /><meshStandardMaterial color={new THREE.Color("#8f9bad").multiplyScalar(dim)} metalness={0.4} roughness={0.4} /></mesh>
      <mesh position={[0, 1.905, 0]}><boxGeometry args={[3.52, 0.03, 2.92]} /><meshBasicMaterial color={glow(PALETTE.mint, m.phase === "retired" ? 0.1 : 1.6)} /></mesh>
      <WindowsAround m={m} w={3.0} d={2.4} h={0.9} y={1.1} cols={8} colsSide={6} rows={2} color={PALETTE.mint} />
      {/* scanner: a sheet of light sweeps the building while a suite runs */}
      <mesh ref={scan} visible={false}><boxGeometry args={[3.42, 0.035, 2.82]} /><meshBasicMaterial color={glow(PALETTE.mint, 3)} transparent opacity={0.75} depthWrite={false} blending={THREE.AdditiveBlending} /></mesh>
      <group ref={dish} position={[-1.0, 2.04, -0.6]}>
        <mesh position={[0, 0.22, 0]}><cylinderGeometry args={[0.03, 0.05, 0.44, 8]} /><meshStandardMaterial color="#8090aa" metalness={0.7} /></mesh>
        <mesh position={[0, 0.5, 0.1]} rotation={[-0.9, 0, 0]}><coneGeometry args={[0.38, 0.2, 20, 1, true]} /><meshStandardMaterial color="#e7edf5" side={THREE.DoubleSide} metalness={0.5} roughness={0.3} /></mesh>
      </group>
      <Beacon position={[1.4, 2.04, -1.1]} height={0.7} color={PALETTE.mint} on={m.phase !== "retired"} />
      {/* one verdict lamp per rival */}
      {rivals.map((r, i) => {
        const ts = state.tests.filter((t) => t.rival === r.key && t.suite !== "browser");
        const failed = ts.some((t) => t.status !== "passed");
        const color = ts.length === 0 ? "#3a4456" : failed ? PALETTE.coral : PALETTE.mint;
        return (
          <mesh key={r.key} position={[(i - (rivals.length - 1) / 2) * 0.62 + 0.4, 2.22, 0.9]}>
            <sphereGeometry args={[0.17, 18, 14]} />
            <meshBasicMaterial color={glow(color, ts.length ? 3 : 0.5)} />
          </mesh>
        );
      })}
    </>
  );
}

export function Arcade({ m, dim, frameUrl, winner }: { m: MachineView; dim: number; frameUrl?: string; winner: boolean }) {
  const [tex, setTex] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    if (!frameUrl) return;
    let alive = true;
    new THREE.TextureLoader().load(frameUrl, (t) => { t.colorSpace = THREE.SRGBColorSpace; if (alive) setTex(t); });
    return () => { alive = false; };
  }, [frameUrl]);
  const bulbs = useRef<THREE.InstancedMesh>(null);
  const stick = useRef<THREE.Group>(null);
  const marquee = useRef<THREE.MeshBasicMaterial>(null);
  const N = 22, c = useMemo(() => new THREE.Color(), []);
  useLayoutEffect(() => {
    const o = new THREE.Object3D();
    for (let i = 0; i < N; i++) {
      const top = i < N / 2, j = top ? i : i - N / 2;
      o.position.set(-1.25 + j * 0.25, top ? 1.98 : 0.42, 1.38);
      o.updateMatrix(); bulbs.current!.setMatrixAt(i, o.matrix); bulbs.current!.setColorAt(i, c.set("#000"));
    }
    bulbs.current!.instanceMatrix.needsUpdate = true;
  }, []);
  useFrame(() => {
    const t = now(), live = m.phase !== "retired" || winner;
    for (let i = 0; i < N; i++) {
      const on = live && (Math.floor(t * (winner ? 9 : m.phase === "working" ? 6 : 2)) + i) % 3 === 0;
      bulbs.current?.setColorAt(i, c.set(i % 2 ? PALETTE.amber : PALETTE.coral).multiplyScalar(on ? 4 : live ? 0.5 : 0.1));
    }
    if (bulbs.current?.instanceColor) bulbs.current.instanceColor.needsUpdate = true;
    if (marquee.current) marquee.current.color.set(PALETTE.coral).multiplyScalar(winner ? 3 + Math.sin(t * 6) : live ? (m.phase === "working" ? 2 : 1.1) : 0.12);
    if (stick.current) stick.current.rotation.z = m.phase === "working" ? Math.sin(t * 5) * 0.4 : 0;
  });
  const screen = (z: number, ry: number) => (
    <group position={[0, 1.2, z]} rotation={[0, ry, 0]}>
      <mesh position={[0, 0, -0.01]}><planeGeometry args={[2.62, 1.6]} /><meshStandardMaterial color="#05070d" metalness={0.6} roughness={0.3} /></mesh>
      <mesh>
        <planeGeometry args={[2.4, 1.4]} />
        {/* keyed: a material compiled without a map ignores one added later */}
        {tex ? <meshBasicMaterial key="frame" map={tex} color={glow("#ffffff", 0.85)} /> : <meshBasicMaterial key="idle" color={glow("#1a2a66", m.phase === "working" ? 1.6 : 0.5)} />}
      </mesh>
    </group>
  );
  return (
    <>
      <Plinth w={3.8} d={3.2} />
      <RoundedBox args={[3.3, 2.2, 2.7]} radius={0.12} position={[0, 1.28, 0]} castShadow receiveShadow>
        <meshStandardMaterial color={new THREE.Color("#1c2540").multiplyScalar(dim)} roughness={0.25} metalness={0.45} />
      </RoundedBox>
      {screen(1.362, 0)}
      {screen(-1.362, Math.PI)}
      <instancedMesh ref={bulbs} args={[undefined, undefined, N]}><sphereGeometry args={[0.055, 10, 8]} /><meshBasicMaterial /></instancedMesh>
      <mesh position={[0, 2.64, 0.9]} castShadow><boxGeometry args={[2.9, 0.46, 0.2]} /><meshStandardMaterial color="#1a0f1a" /></mesh>
      <mesh position={[0, 2.64, 1.005]}><planeGeometry args={[2.7, 0.3]} /><meshBasicMaterial ref={marquee} /></mesh>
      <WindowWall m={m} w={2.3} h={1.3} cols={4} rows={3} color={PALETTE.coral} position={[1.662, 1.25, 0]} rotY={Math.PI / 2} />
      <WindowWall m={m} w={2.3} h={1.3} cols={4} rows={3} color={PALETTE.coral} position={[-1.662, 1.25, 0]} rotY={-Math.PI / 2} />
      {/* a giant joystick on the roof wiggles while Chromium is pressing keys */}
      <group position={[0.9, 2.4, -0.4]}>
        <mesh position={[0, 0.06, 0]}><cylinderGeometry args={[0.42, 0.48, 0.14, 20]} /><meshStandardMaterial color="#2a3350" metalness={0.5} roughness={0.4} /></mesh>
        <group ref={stick}>
          <mesh position={[0, 0.42, 0]}><cylinderGeometry args={[0.045, 0.045, 0.6, 10]} /><meshStandardMaterial color="#aab4c8" metalness={0.8} roughness={0.25} /></mesh>
          <mesh position={[0, 0.78, 0]}><sphereGeometry args={[0.17, 18, 14]} /><meshBasicMaterial color={glow(PALETTE.coral, m.phase === "retired" && !winner ? 0.3 : 2.4)} /></mesh>
        </group>
      </group>
      <Beacon position={[-1.3, 2.4, -1.0]} height={0.7} on={m.phase !== "retired"} />
    </>
  );
}

/** The warehouse: a tower of disk platters. They spin on writes, a column of light flashes on each checkpoint,
 *  every checkpoint leaves a floating marker, and every branch orbits as a small satellite disk. */
export function Warehouse({ m, wh }: { m: MachineView; wh: WarehouseView }) {
  const platters = useRef<(THREE.Group | null)[]>([]);
  const rings = useRef<THREE.MeshBasicMaterial[]>([]);
  const orbit = useRef<THREE.Group>(null);
  const marks = useRef<THREE.Group>(null);
  const flash = useRef({ n: 0, at: -99 });
  const busy = m.phase === "working";
  useFrame((_, dt) => {
    const t = now();
    if (wh.checkpoints.length > flash.current.n) flash.current = { n: wh.checkpoints.length, at: t };
    platters.current.forEach((p, i) => { if (p) p.rotation.y += dt * (busy ? 2.4 : 0.25) * (i % 2 ? -1 : 1); });
    rings.current.forEach((r, i) => r?.color.set(PALETTE.mint).multiplyScalar(m.phase === "done" ? 0.9 : (busy ? 2.4 : 1.2) + (busy ? 1.0 : 0.3) * Math.sin(t * (busy ? 7 : 1.5) + i)));
    if (orbit.current) orbit.current.rotation.y = t * 0.25;
    if (marks.current) marks.current.rotation.y = -t * 0.8;
  });
  const N = 5;
  return (
    <group>
      <mesh position={[0, 0.14, 0]} castShadow receiveShadow><cylinderGeometry args={[1.6, 1.75, 0.28, 48]} /><meshStandardMaterial color="#1b2740" metalness={0.5} roughness={0.5} /></mesh>
      <mesh position={[0, 0.285, 0]} rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[1.5, 1.6, 64]} /><meshBasicMaterial color={glow(PALETTE.mint, 1.6)} /></mesh>
      {Array.from({ length: N }, (_, i) => (
        <group key={i} ref={(g) => { platters.current[i] = g; }} position={[0, 0.58 + i * 0.5, 0]}>
          <mesh castShadow><cylinderGeometry args={[1.22, 1.22, 0.3, 48]} /><meshStandardMaterial color="#93a6c6" metalness={0.75} roughness={0.22} /></mesh>
          <mesh position={[0, 0.156, 0]} rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[0.5, 1.18, 48]} /><meshBasicMaterial ref={(r) => { if (r) rings.current[i] = r; }} side={THREE.DoubleSide} /></mesh>
          {/* a notch, so the spin is visible */}
          <mesh position={[0.95, 0, 0]}><boxGeometry args={[0.58, 0.31, 0.1]} /><meshStandardMaterial color="#0d1626" /></mesh>
        </group>
      ))}
      <mesh position={[0, 1.7, 0]}><cylinderGeometry args={[0.2, 0.2, 3.2, 16]} /><meshStandardMaterial color="#27344f" metalness={0.8} roughness={0.3} /></mesh>
      <mesh position={[0, 3.25, 0]}><sphereGeometry args={[0.22, 20, 16]} /><meshBasicMaterial color={glow(PALETTE.amber, busy ? 4 : 2)} /></mesh>
      <Pillar color={PALETTE.mint} height={20} radius={0.5} strength={() => 0.35 + (busy ? 0.5 : 0) + 3 * Math.max(0, 1 - (now() - flash.current.at) / 1.6)} />
      <Pillar color={PALETTE.amber} height={24} radius={2.0} strength={() => 2.2 * Math.max(0, 1 - (now() - flash.current.at) / 1.6)} />
      {/* checkpoints: frozen moments, stacked above the disk */}
      <group ref={marks} position={[0, 3.9, 0]}>
        {wh.checkpoints.map((cp, i) => (
          <mesh key={cp.name} position={[0, i * 0.5, 0]}><octahedronGeometry args={[0.24, 0]} /><meshBasicMaterial color={glow(PALETTE.amber, 3)} wireframe={false} /></mesh>
        ))}
      </group>
      {/* branches: copy-on-write disks split off a checkpoint */}
      <group ref={orbit}>
        {wh.branches.map((b, i) => {
          const a = (i / Math.max(wh.branches.length, 3)) * Math.PI * 2, rewind = b.name.startsWith("rewind");
          return (
            <group key={b.name} position={[Math.cos(a) * 2.25, 1.3 + (i % 2) * 0.5, Math.sin(a) * 2.25]}>
              <mesh castShadow><cylinderGeometry args={[0.36, 0.36, 0.16, 28]} /><meshStandardMaterial color="#93a6c6" metalness={0.75} roughness={0.22} /></mesh>
              <mesh position={[0, 0.085, 0]} rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[0.14, 0.33, 28]} /><meshBasicMaterial color={glow(rewind ? PALETTE.coral : PALETTE.amber, 2.6)} side={THREE.DoubleSide} /></mesh>
              <mesh position={[-Math.cos(a) * 0.72, 0, -Math.sin(a) * 0.72]} rotation={[0, -a, Math.PI / 2]}>
                <cylinderGeometry args={[0.012, 0.012, 1.1, 6]} /><meshBasicMaterial color={glow(rewind ? PALETTE.coral : PALETTE.amber, 1.6)} />
              </mesh>
            </group>
          );
        })}
      </group>
      <Sparks active={busy} color={PALETTE.mint} y={3.2} spread={1.4} count={18} />
    </group>
  );
}

/** Rings that collapse onto a slot when a rival is rewound: time running backwards. */
export function RewindVortex({ color }: { color: string }) {
  const rings = useRef<(THREE.Mesh | null)[]>([]);
  const born = useRef(now());
  useFrame(() => {
    const k = clamp01((now() - born.current) / 4.5);
    rings.current.forEach((r, i) => {
      if (!r) return;
      const p = (1 - ((k * 3 + i / 4) % 1));
      r.visible = k < 1;
      r.scale.setScalar(0.4 + p * 2.8);
      r.position.y = 0.3 + (1 - p) * 2.6;
      r.rotation.z = -now() * 3 - i;
      (r.material as THREE.MeshBasicMaterial).opacity = (1 - p) * (1 - k);
    });
  });
  return (
    <>
      {[0, 1, 2, 3].map((i) => (
        <mesh key={i} ref={(r) => { rings.current[i] = r; }} rotation={[-Math.PI / 2, 0, 0]}>
          <torusGeometry args={[1, 0.035, 6, 48, Math.PI * 1.6]} />
          <meshBasicMaterial color={glow(color, 3.5)} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
        </mesh>
      ))}
    </>
  );
}
