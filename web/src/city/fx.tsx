// Shaders, particles and post-processing for the city. Everything here is procedural: no textures, no assets.
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { PULSES, clamp01, now, pulses, type V3 } from "./layout";

export const FOG = new THREE.Color("#0b1124");
const END = "\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n";
const HASH = "float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }\n";

/** Bloom: anything brighter than white glows. Renders the scene itself (priority 1 turns off R3F's own render). */
export function Effects({ bloom }: { bloom: boolean }) {
  const { gl, scene, camera, size, viewport } = useThree();
  const composer = useMemo(() => {
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    const c = new EffectComposer(gl, rt);
    c.addPass(new RenderPass(scene, camera));
    c.addPass(new UnrealBloomPass(new THREE.Vector2(4, 4), 0.62, 0.75, 0.92));
    c.addPass(new OutputPass());
    return c;
  }, [gl, scene, camera]);
  useEffect(() => { composer.setPixelRatio(viewport.dpr); composer.setSize(size.width, size.height); }, [composer, size, viewport.dpr]);
  useEffect(() => () => composer.dispose(), [composer]);
  useFrame((_, dt) => { if (bloom) composer.render(dt); else gl.render(scene, camera); }, 1);
  return null;
}

/** Night sky: gradient, horizon glow and a few thousand procedural stars. */
export function Sky() {
  const mat = useRef<THREE.ShaderMaterial>(null);
  useFrame(() => { if (mat.current) mat.current.uniforms.uTime.value = now(); });
  const uniforms = useMemo(() => ({ uTime: { value: 0 }, uFog: { value: FOG } }), []);
  return (
    <mesh scale={160} renderOrder={-10}>
      <sphereGeometry args={[1, 48, 24]} />
      <shaderMaterial ref={mat} side={THREE.BackSide} depthWrite={false} fog={false} uniforms={uniforms}
        vertexShader={"varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }"}
        fragmentShader={`uniform float uTime; uniform vec3 uFog; varying vec3 vDir;\n${HASH}
          void main(){
            vec3 d = normalize(vDir); float h = d.y;
            vec3 top = vec3(0.004, 0.008, 0.03), glow = vec3(0.30, 0.10, 0.34), teal = vec3(0.02, 0.16, 0.22);
            vec3 col = mix(uFog, top, smoothstep(0.0, 0.5, h));
            float az = atan(d.z, d.x);
            col += mix(glow, teal, 0.5 + 0.5 * sin(az * 1.0 + 0.6)) * pow(1.0 - clamp(h, 0.0, 1.0), 7.0) * 0.55;
            vec2 uv = vec2(az * 38.0, asin(clamp(h, -1.0, 1.0)) * 60.0);
            vec2 cell = floor(uv); float r = hash(cell);
            float star = step(0.972, r) * smoothstep(0.42, 0.0, length(fract(uv) - 0.5));
            col += vec3(0.8, 0.9, 1.0) * star * (0.5 + 0.5 * sin(uTime * (1.0 + r * 3.0) + r * 40.0)) * smoothstep(0.03, 0.3, h) * 1.4;
            col = mix(uFog, col, smoothstep(-0.02, 0.03, h));
            gl_FragColor = vec4(col, 1.0);${END}
          }`} />
    </mesh>
  );
}

/** The ground: a circuit-board grid that carries a shockwave for every fork, checkpoint and rewind. */
export function Ground() {
  const mat = useRef<THREE.ShaderMaterial>(null);
  const uniforms = useMemo(() => ({
    uTime: { value: 0 }, uFog: { value: FOG },
    uPulse: { value: Array.from({ length: PULSES }, () => new THREE.Vector3(0, 0, -99)) },
    uPulseCol: { value: Array.from({ length: PULSES }, () => new THREE.Color(0, 0, 0)) },
  }), []);
  useFrame(() => {
    const u = mat.current?.uniforms; if (!u) return;
    u.uTime.value = now();
    for (let i = 0; i < PULSES; i++) {
      const p = pulses[i];
      u.uPulse.value[i].set(p?.x ?? 0, p?.z ?? 0, p?.t ?? -99);
      if (p) u.uPulseCol.value[i].copy(p.color);
    }
  });
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]}>
        <circleGeometry args={[90, 64]} />
        <shaderMaterial ref={mat} uniforms={uniforms} fog={false}
          vertexShader={"varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }"}
          fragmentShader={`uniform float uTime; uniform vec3 uFog; uniform vec3 uPulse[${PULSES}]; uniform vec3 uPulseCol[${PULSES}]; varying vec3 vW;
            float grid(vec2 p, float s){ vec2 q = p / s; vec2 g = abs(fract(q - 0.5) - 0.5) / fwidth(q); return 1.0 - min(min(g.x, g.y), 1.0); }
            void main(){
              vec2 p = vW.xz; float d = length(p);
              float plaza = smoothstep(1.0, 0.0, max(abs(p.x + 0.3) - 12.6, abs(p.y - 0.4) - 8.4));
              vec3 col = mix(vec3(0.012, 0.018, 0.045), vec3(0.035, 0.05, 0.105), plaza);
              float g1 = grid(p, 1.0), g5 = grid(p, 5.0);
              col += vec3(0.05, 0.13, 0.30) * g1 * (0.10 + 0.22 * plaza);
              col += vec3(0.07, 0.24, 0.50) * g5 * (0.35 + 0.35 * sin(d * 0.55 - uTime * 1.1));
              float edge = smoothstep(0.35, 0.0, abs(max(abs(p.x + 0.3) - 12.6, abs(p.y - 0.4) - 8.4) - 0.5));
              col += vec3(0.10, 0.45, 0.75) * edge * (0.7 + 0.3 * sin(uTime * 2.0 + p.x * 0.6 + p.y * 0.6));
              for (int i = 0; i < ${PULSES}; i++) {
                float age = uTime - uPulse[i].z;
                if (age > 0.0 && age < 3.2) {
                  float ring = smoothstep(0.7, 0.0, abs(length(p - uPulse[i].xy) - age * 6.5)) * (1.0 - age / 3.2);
                  col += uPulseCol[i] * ring * (0.5 + g1 * 2.5);
                }
              }
              col = mix(col, uFog, smoothstep(20.0, 70.0, d));
              gl_FragColor = vec4(col, 1.0);${END}
            }`} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.012, 0]} receiveShadow>
        <planeGeometry args={[34, 26]} />
        <shadowMaterial transparent opacity={0.42} />
      </mesh>
    </group>
  );
}

/** A ring of dark towers with flickering windows, so the city has a horizon from every angle. */
export function Skyline({ count = 150 }: { count?: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const mat = useRef<THREE.ShaderMaterial>(null);
  const uniforms = useMemo(() => ({ uTime: { value: 0 }, uFog: { value: FOG } }), []);
  useLayoutEffect(() => {
    const o = new THREE.Object3D();
    let s = 7;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < count; i++) {
      const a = rnd() * Math.PI * 2, r = 36 + rnd() * 36;
      const w = 1.6 + rnd() * 2.6, h = 2 + rnd() * rnd() * (5 + r * 0.32), dpt = 1.6 + rnd() * 2.6;
      o.position.set(Math.cos(a) * r * 1.15, h / 2, Math.sin(a) * r);
      o.rotation.y = rnd() * Math.PI;
      o.scale.set(w, h, dpt);
      o.updateMatrix();
      ref.current!.setMatrixAt(i, o.matrix);
    }
    ref.current!.instanceMatrix.needsUpdate = true;
  }, [count]);
  useFrame(() => { if (mat.current) mat.current.uniforms.uTime.value = now(); });
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]} frustumCulled={false}>
      <boxGeometry args={[1, 1, 1]} />
      <shaderMaterial ref={mat} uniforms={uniforms} fog={false}
        vertexShader={`varying vec3 vP; varying vec3 vN; varying vec3 vW; varying float vSeed;
          void main(){
            vec3 s = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
            vP = position * s; vN = normal; vSeed = instanceMatrix[3].x * 3.1 + instanceMatrix[3].z * 1.7;
            vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0); vW = w.xyz;
            gl_Position = projectionMatrix * viewMatrix * w;
          }`}
        fragmentShader={`uniform float uTime; uniform vec3 uFog; varying vec3 vP; varying vec3 vN; varying vec3 vW; varying float vSeed;\n${HASH}
          void main(){
            vec3 col = vec3(0.02, 0.028, 0.06) * (0.6 + 0.4 * abs(vN.x));
            if (abs(vN.y) < 0.5) {
              vec2 uv = (abs(vN.x) > 0.5 ? vP.zy : vP.xy) * vec2(2.4, 1.7);
              vec2 cell = floor(uv); vec2 f = fract(uv);
              float r = hash(cell + floor(vSeed));
              float lit = step(0.80, r) * step(0.22, f.x) * step(f.x, 0.78) * step(0.25, f.y) * step(f.y, 0.72);
              float tw = 0.75 + 0.25 * sin(uTime * (0.4 + r) + r * 60.0);
              col += mix(vec3(1.0, 0.72, 0.38), vec3(0.35, 0.75, 1.0), step(0.93, r)) * lit * tw * 0.75;
            } else col += vec3(0.02, 0.04, 0.08);
            col = mix(col, uFog, smoothstep(34.0, 96.0, length(vW.xz)) * 0.92);
            gl_FragColor = vec4(col, 1.0);${END}
          }`} />
    </instancedMesh>
  );
}

/** Dust and data motes drifting up through the city. */
export function Motes({ count = 320 }: { count?: number }) {
  const ref = useRef<THREE.Points>(null);
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) { pos[i * 3] = (Math.random() - 0.5) * 44; pos[i * 3 + 1] = Math.random() * 14; pos[i * 3 + 2] = (Math.random() - 0.5) * 34; }
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    return g;
  }, [count]);
  useFrame((_, dt) => {
    const a = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < count; i++) { let y = a.getY(i) + dt * (0.15 + (i % 7) * 0.03); if (y > 14) y = 0; a.setY(i, y); }
    a.needsUpdate = true;
    if (ref.current) ref.current.rotation.y = now() * 0.01;
  });
  return (
    <points ref={ref} geometry={geo}>
      <pointsMaterial size={0.07} color="#8fc7ff" transparent opacity={0.55} depthWrite={false} blending={THREE.AdditiveBlending} sizeAttenuation />
    </points>
  );
}

/** Small delivery drones circling the plaza. */
export function Drones() {
  const refs = useRef<(THREE.Group | null)[]>([]);
  useFrame(() => {
    const t = now();
    refs.current.forEach((g, i) => {
      if (!g) return;
      const a = t * (0.16 + i * 0.05) * (i % 2 ? -1 : 1) + i * 2.1, r = 11 + i * 3.2;
      g.position.set(Math.cos(a) * r * 1.15, 6.5 + i * 1.3 + Math.sin(t * 0.9 + i) * 0.5, Math.sin(a) * r);
      g.rotation.y = -a + (i % 2 ? Math.PI : 0);
    });
  });
  return (
    <>
      {[0, 1, 2].map((i) => (
        <group key={i} ref={(g) => { refs.current[i] = g; }}>
          <mesh><boxGeometry args={[0.34, 0.08, 0.22]} /><meshStandardMaterial color="#1b2740" metalness={0.6} roughness={0.4} /></mesh>
          <mesh position={[0, -0.07, 0]}><sphereGeometry args={[0.05, 8, 8]} /><meshBasicMaterial color={new THREE.Color(i === 1 ? "#ff786f" : "#7fd4ff").multiplyScalar(4)} /></mesh>
        </group>
      ))}
    </>
  );
}

/** A glowing path on the ground between two buildings; dashes run along it while data is moving. */
export function Conduit({ from, to, color, activity }: { from: V3; to: V3; color: string; activity: () => { at: number; dir: number } | undefined }) {
  const mat = useRef<THREE.ShaderMaterial>(null);
  const dx = to[0] - from[0], dz = to[2] - from[2], len = Math.hypot(dx, dz);
  const uniforms = useMemo(() => ({ uTime: { value: 0 }, uActive: { value: 0 }, uDir: { value: 1 }, uLen: { value: len }, uColor: { value: new THREE.Color(color) } }), []);
  useFrame(() => {
    const u = mat.current?.uniforms; if (!u) return;
    const a = activity();
    u.uTime.value = now(); u.uLen.value = len; u.uColor.value.set(color);
    u.uActive.value = a ? clamp01(1 - (now() - a.at) / 3.5) : 0;
    if (a) u.uDir.value = a.dir;
  });
  return (
    <group position={[(from[0] + to[0]) / 2, 0.035, (from[2] + to[2]) / 2]} rotation={[0, -Math.atan2(dz, dx), 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[len, 0.7]} />
        <shaderMaterial ref={mat} uniforms={uniforms} transparent depthWrite={false} blending={THREE.AdditiveBlending} fog={false}
          vertexShader={"varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }"}
          fragmentShader={`uniform float uTime, uActive, uDir, uLen; uniform vec3 uColor; varying vec2 vUv;
            void main(){
              float y = abs(vUv.y - 0.5) * 2.0;
              float core = smoothstep(0.22, 0.0, y), halo = smoothstep(1.0, 0.0, y);
              float dash = smoothstep(0.55, 1.0, fract(vUv.x * uLen * 0.55 - uTime * 2.6 * uDir));
              float ends = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.92, vUv.x);
              float a = (core * 0.16 + uActive * (core * dash * 3.0 + halo * 0.35)) * ends;
              gl_FragColor = vec4(uColor * a, a);${END}
            }`} />
      </mesh>
    </group>
  );
}

const UP = new THREE.Vector3(0, 1, 0);
/** A short-lived energy beam between two points (a fork leaving the workshop, a rewind arriving). */
export function Beam({ from, to, color, life = 2.4, radius = 0.09 }: { from: V3; to: V3; color: string; life?: number; radius?: number }) {
  const mesh = useRef<THREE.Mesh>(null);
  const head = useRef<THREE.Mesh>(null);
  const born = useRef(now());
  const { mid, q, len, a, b } = useMemo(() => {
    const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
    const d = b.clone().sub(a);
    return { a, b, mid: a.clone().add(b).multiplyScalar(0.5), q: new THREE.Quaternion().setFromUnitVectors(UP, d.clone().normalize()), len: d.length() };
  }, [from[0], from[1], from[2], to[0], to[1], to[2]]);
  const c = useMemo(() => new THREE.Color(color).multiplyScalar(3.5), [color]);
  useFrame(() => {
    const k = (now() - born.current) / life;
    if (mesh.current) {
      mesh.current.visible = k < 1;
      (mesh.current.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - k) * (0.6 + 0.4 * Math.sin(now() * 40));
      mesh.current.scale.set(1 + k * 1.5, len, 1 + k * 1.5);
    }
    if (head.current) { head.current.visible = k < 0.5; head.current.position.lerpVectors(a, b, clamp01(k * 2)); }
  });
  return (
    <>
      <mesh ref={mesh} position={mid} quaternion={q}>
        <cylinderGeometry args={[radius, radius, 1, 10, 1, true]} />
        <meshBasicMaterial color={c} transparent depthWrite={false} blending={THREE.AdditiveBlending} fog={false} />
      </mesh>
      <mesh ref={head}><sphereGeometry args={[radius * 3.2, 14, 12]} /><meshBasicMaterial color={c} fog={false} /></mesh>
    </>
  );
}

/** Sparks thrown off a building while its agent is writing code. */
export function Sparks({ active, color, y, spread = 1.1, count = 26 }: { active: boolean; color: string; y: number; spread?: number; count?: number }) {
  const geo = useMemo(() => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3)); return g; }, [count]);
  const ref = useRef<THREE.Points>(null);
  useFrame(() => {
    if (!ref.current) return;
    ref.current.visible = active;
    if (!active) return;
    const t = now(), a = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < count; i++) {
      const s = (i * 0.618) % 1, k = (t * (0.5 + s * 0.7) + s * 9) % 1, ang = s * 40 + i;
      a.setXYZ(i, Math.cos(ang) * spread * k, y + k * 1.9 - k * k * 1.3, Math.sin(ang) * spread * k);
    }
    a.needsUpdate = true;
  });
  return (
    <points ref={ref} geometry={geo} frustumCulled={false}>
      <pointsMaterial size={0.11} color={new THREE.Color(color).multiplyScalar(3)} transparent depthWrite={false} blending={THREE.AdditiveBlending} sizeAttenuation />
    </points>
  );
}

/** Fireworks over the winner. */
export function Confetti({ y = 5, count = 180 }: { y?: number; count?: number }) {
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const col = new Float32Array(count * 3), c = new THREE.Color();
    const pal = ["#FFBC66", "#69D9B0", "#FF786F", "#7fd4ff", "#ff4fd8"];
    for (let i = 0; i < count; i++) { c.set(pal[i % pal.length]).multiplyScalar(3); col.set([c.r, c.g, c.b], i * 3); }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    return g;
  }, [count]);
  useFrame(() => {
    const t = now(), a = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < count; i++) {
      const burst = i % 3, s = (i * 0.618) % 1, k = (t / 2.6 + burst / 3) % 1;
      const th = s * Math.PI * 2 * 7, ph = Math.acos(1 - 2 * ((i * 0.37) % 1)), r = 3.2 * (1 - Math.pow(1 - k, 3));
      a.setXYZ(i, (burst - 1) * 1.6 + Math.sin(ph) * Math.cos(th) * r, y + burst * 0.7 + Math.cos(ph) * r - k * k * 2.2, Math.sin(ph) * Math.sin(th) * r);
    }
    a.needsUpdate = true;
  });
  return (
    <points geometry={geo} frustumCulled={false}>
      <pointsMaterial size={0.13} vertexColors transparent depthWrite={false} blending={THREE.AdditiveBlending} sizeAttenuation />
    </points>
  );
}

/** A soft column of light (the winner's spotlight, the warehouse's data core). */
export function Pillar({ color, height = 14, radius = 1.2, strength = 1 }: { color: string; height?: number; radius?: number; strength?: number | (() => number) }) {
  const mat = useRef<THREE.ShaderMaterial>(null);
  const uniforms = useMemo(() => ({ uTime: { value: 0 }, uStrength: { value: 1 }, uColor: { value: new THREE.Color(color) } }), []);
  useFrame(() => {
    const u = mat.current?.uniforms; if (!u) return;
    u.uTime.value = now(); u.uColor.value.set(color);
    u.uStrength.value = typeof strength === "function" ? strength() : strength;
  });
  return (
    <mesh position={[0, height / 2, 0]}>
      <cylinderGeometry args={[radius * 0.55, radius, height, 28, 1, true]} />
      <shaderMaterial ref={mat} uniforms={uniforms} transparent depthWrite={false} side={THREE.DoubleSide} blending={THREE.AdditiveBlending} fog={false}
        vertexShader={"varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }"}
        fragmentShader={`uniform float uTime, uStrength; uniform vec3 uColor; varying vec2 vUv;
          void main(){
            float fade = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 2.2); // clamp: MSAA can push uv past 1, and pow(<0) is NaN, which bloom smears over the whole frame
            float streak = 0.6 + 0.4 * sin(vUv.x * 60.0 + uTime * 1.5) * sin(vUv.y * 30.0 - uTime * 5.0);
            float a = fade * streak * 0.55 * uStrength;
            gl_FragColor = vec4(uColor * a * 2.0, a);${END}
          }`} />
    </mesh>
  );
}

/** A frozen-time dome: the paused workshop is the moment every rival (and every rewind) is forked from. */
export function Dome({ color, radius = 2.7, squash = 0.9 }: { color: string; radius?: number; squash?: number }) {
  const mat = useRef<THREE.ShaderMaterial>(null);
  const born = useRef(now());
  const uniforms = useMemo(() => ({ uTime: { value: 0 }, uIn: { value: 0 }, uColor: { value: new THREE.Color(color) } }), []);
  useFrame(() => { const u = mat.current?.uniforms; if (u) { u.uTime.value = now(); u.uIn.value = clamp01((now() - born.current) / 1.2); } });
  return (
    <mesh scale={[radius, radius * squash, radius]}>
      <sphereGeometry args={[1, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2]} />
      <shaderMaterial ref={mat} uniforms={uniforms} transparent depthWrite={false} side={THREE.DoubleSide} blending={THREE.AdditiveBlending} fog={false}
        vertexShader={"varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vP = position; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }"}
        fragmentShader={`uniform float uTime, uIn; uniform vec3 uColor; varying vec3 vN; varying vec3 vV; varying vec3 vP;
          void main(){
            float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
            float lines = smoothstep(0.9, 1.0, fract(vP.y * 9.0 - uTime * 0.25));
            float hexa = smoothstep(0.92, 1.0, fract(atan(vP.z, vP.x) * 5.1)) * 0.5;
            float a = (fres * 0.75 + lines * 0.35 + hexa * 0.25 + 0.03) * step(vP.y, uIn) * (0.8 + 0.2 * sin(uTime * 1.3));
            gl_FragColor = vec4(uColor * a * 1.6, a);${END}
          }`} />
    </mesh>
  );
}

/** Rotating dashed ring on the ground: selection, hover, and "network locked". */
export function GroundRing({ radius, color, speed = 0.4, width = 0.12, dashes = 24, opacity = 1 }: { radius: number; color: string; speed?: number; width?: number; dashes?: number; opacity?: number }) {
  const mesh = useRef<THREE.Mesh>(null);
  const uniforms = useMemo(() => ({ uColor: { value: new THREE.Color(color) }, uDashes: { value: dashes }, uOpacity: { value: opacity } }), []);
  useFrame(() => {
    if (!mesh.current) return;
    mesh.current.rotation.z = now() * speed;
    const u = (mesh.current.material as THREE.ShaderMaterial).uniforms; u.uColor.value.set(color); u.uOpacity.value = opacity;
  });
  return (
    <mesh ref={mesh} position={[0, 0.045, 0]} rotation={[-Math.PI / 2, 0, 0]}>
      <ringGeometry args={[radius, radius + width, 96, 1]} />
      <shaderMaterial uniforms={uniforms} transparent depthWrite={false} blending={THREE.AdditiveBlending} fog={false} side={THREE.DoubleSide}
        vertexShader={"varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }"}
        fragmentShader={`uniform vec3 uColor; uniform float uDashes, uOpacity; varying vec3 vP;
          void main(){ float a = step(0.35, fract(atan(vP.y, vP.x) / 6.28318 * uDashes)) * uOpacity; gl_FragColor = vec4(uColor * a * 1.8, a);${END} }`} />
    </mesh>
  );
}

/** Wireframe hologram of a box: blueprints on the empty plaza, and the outline a fork materialises from. */
export function Hologram({ size, color, opacity = 0.5, fadeIn }: { size: V3; color: string; opacity?: number; fadeIn?: { born: number; life: number } }) {
  const geo = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(size[0], size[1], size[2])), [size[0], size[1], size[2]]);
  const mat = useRef<THREE.LineBasicMaterial>(null);
  useFrame(() => {
    if (!mat.current) return;
    const k = fadeIn ? clamp01((now() - fadeIn.born) / fadeIn.life) : 0;
    mat.current.opacity = fadeIn ? opacity * (1 - k) : opacity * (0.55 + 0.45 * Math.sin(now() * 1.6 + size[0] * 3));
    mat.current.visible = mat.current.opacity > 0.01;
  });
  return (
    <lineSegments geometry={geo} position={[0, size[1] / 2 + 0.02, 0]}>
      <lineBasicMaterial ref={mat} color={new THREE.Color(color).multiplyScalar(2)} transparent opacity={opacity} depthWrite={false} blending={THREE.AdditiveBlending} fog={false} />
    </lineSegments>
  );
}
