import * as THREE from "three";
import type { MachineView } from "../state";

export const PALETTE = {
  midnight: "#0a0f1e", slate: "#33445B", ivory: "#F4EBDD", amber: "#FFBC66", mint: "#69D9B0", coral: "#FF786F", ice: "#7fd4ff",
};
export const STYLE_ACCENT: Record<string, string> = {
  "Neon synthwave": "#ff4fd8", "Cozy pixel arcade": "#ff9f43", "Minimal zen": "#b9d2ff", "Toxic glitch": "#a6ff00",
};
export const accentOf = (m: MachineView) =>
  m.role === "rival" ? STYLE_ACCENT[m.style ?? ""] ?? PALETTE.amber
  : m.role === "lab" ? PALETTE.mint : m.role === "arcade" ? PALETTE.coral : m.role === "warehouse" ? PALETTE.mint : PALETTE.amber;

export type V3 = [number, number, number];
/** The warehouse disk sits in the middle: every build passes through it. */
export const HOME: Record<string, V3> = { workshop: [-6.2, 0, -4.6], warehouse: [0.2, 0, -0.9], lab: [7.2, 0, -4.4], arcade: [7.6, 0, 3.8] };
/** footprint + height, used for holograms, labels and camera framing */
export const SIZE: Record<string, V3> = { workshop: [3.8, 3.3, 3.0], rival: [2.5, 2.7, 2.1], lab: [3.3, 2.6, 2.7], arcade: [3.3, 3.1, 2.7], warehouse: [3.0, 3.6, 3.0] };
const RIVAL_Z = 5.3, RIVAL_X = -4.3, RIVAL_SPAN = 3.7;
export const rivalSlot = (i: number, n: number): V3 => [RIVAL_X + (i - (n - 1) / 2) * RIVAL_SPAN, 0, RIVAL_Z];

export function positionOf(m: MachineView, all: MachineView[]): V3 {
  if (m.role !== "rival") return HOME[m.role];
  // A rewind's fresh fork stands in the slot of the rival it replaced; replaced rivals leave the street.
  const order = all.filter((x) => x.role === "rival" && !x.slotKey).map((x) => x.key);
  const rivals = all.filter((x) => x.role === "rival" && !x.replacedBy)
    .sort((a, b) => order.indexOf(a.slotKey ?? a.key) - order.indexOf(b.slotKey ?? b.key));
  const i = Math.max(0, rivals.findIndex((x) => x.key === m.key));
  return rivalSlot(i, Math.max(rivals.length, 1));
}

export function titleOf(m: MachineView) {
  return m.role === "rival" ? `${m.rewound ? "⏪ " : ""}${m.style ?? m.key}` : m.role === "lab" ? "Test Lab" : m.role === "arcade" ? "Arcade"
    : m.role === "warehouse" ? "Warehouse · Archil disk" : "Workshop";
}

/** One shared clock (seconds since page load) so shaders, pulses and React effects agree on "now". */
const T0 = performance.now();
export const now = () => (performance.now() - T0) / 1000;

/** Ground shockwaves: anything can fire one, the ground shader draws them. */
export const PULSES = 8;
export const pulses: { x: number; z: number; t: number; color: THREE.Color }[] = [];
export function pulse(p: V3, color: string) {
  pulses.push({ x: p[0], z: p[2], t: now(), color: new THREE.Color(color) });
  if (pulses.length > PULSES) pulses.shift();
}

export const easeOutCubic = (k: number) => 1 - Math.pow(1 - k, 3);
export const easeOutBack = (k: number) => 1 + 2.2 * Math.pow(k - 1, 3) + 1.2 * Math.pow(k - 1, 2);
export const clamp01 = (k: number) => Math.min(1, Math.max(0, k));
