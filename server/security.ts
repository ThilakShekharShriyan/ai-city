// Guards for hosting AI City publicly: who may start a live build, how many, from where, and with what input.
// Live builds spend real money (Archil compute + Claude tokens), so everything here fails closed.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";

const env = (k: string) => (process.env[k] ?? "").trim();
const int = (k: string, d: number) => {
  const n = Number(env(k));
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : d;
};

export const LIMITS = {
  maxConcurrent: int("AI_CITY_MAX_CONCURRENT", 2),
  maxRunsPerDay: int("AI_CITY_MAX_RUNS_PER_DAY", 25),
  perIpPerHour: int("AI_CITY_MAX_RUNS_PER_IP_HOUR", 3),
  ssePerIp: 8,
  sseTotal: 200,
  bodyBytes: 8 * 1024,
  promptMin: 3,
  promptMax: 300,
};

const sha256 = (s: string) => createHash("sha256").update(s).digest();
export const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");

/** Constant-time string comparison via fixed-length digests. */
export function safeEqual(a: string, b: string) {
  return timingSafeEqual(sha256(a), sha256(b));
}

// ---------------------------------------------------------------- access

const CODES = env("AI_CITY_ACCESS_CODES").split(",").map((c) => c.trim()).filter(Boolean);
export type Access = "open" | "code" | "closed";
export function accessMode(): Access {
  if (CODES.length) return "code";
  if (env("AI_CITY_PUBLIC") === "1") return "closed";
  return "open";
}
export const buildsDisabled = () => env("AI_CITY_BUILDS_DISABLED") === "1";
export const isPublic = () => env("AI_CITY_PUBLIC") === "1" || CODES.length > 0;

/** True if the presented code matches any configured code. Every code is compared, so timing doesn't leak which one. */
export function codeAccepted(presented: string | undefined) {
  if (!presented) return false;
  let ok = false;
  for (const c of CODES) ok = safeEqual(presented, c) || ok;
  return ok;
}

// ---------------------------------------------------------------- owner tokens

export function newOwnerToken() {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: sha256Hex(token) };
}
export function ownerMatches(presented: string | undefined, storedHash: string | null) {
  if (!presented || !storedHash) return false;
  return safeEqual(sha256Hex(presented), storedHash);
}
/** Parse `x-owner-tokens` (comma list, max 20) into hashes. */
export function ownerHashesFrom(header: string | undefined) {
  return (header ?? "").split(",").map((t) => t.trim()).filter((t) => /^[A-Za-z0-9_-]{20,100}$/.test(t)).slice(0, 20).map(sha256Hex);
}

// ---------------------------------------------------------------- client ip

/** Rate-limit key for a visitor: IPv4 as-is, IPv4-mapped IPv6 unwrapped, other IPv6 by /64 (one subscriber's prefix). */
export function visitorKey(addr: string): string {
  let a = addr.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (a.startsWith("::ffff:") && a.includes(".")) a = a.slice(7);
  if (!a.includes(":")) return a || "unknown";
  if (a === "::1") return "loopback";
  const [head, tail = ""] = a.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const full = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

export function clientIp(c: Context): string {
  if (env("AI_CITY_TRUST_PROXY") === "1") {
    // Fly sets Fly-Client-IP itself; a client can't forge it the way it can prepend to X-Forwarded-For.
    const fly = c.req.header("fly-client-ip");
    if (fly) return visitorKey(fly.trim().slice(0, 64));
    const xff = c.req.header("x-forwarded-for");
    if (xff) return visitorKey(xff.split(",")[0].trim().slice(0, 64));
  }
  try {
    const a = getConnInfo(c).remote.address ?? "unknown";
    return a === "127.0.0.1" ? "loopback" : visitorKey(a);
  } catch {
    return "unknown";
  }
}

// ---------------------------------------------------------------- per-ip run rate limit (in memory)

const HOUR = 3600_000;
const starts = new Map<string, number[]>();
/** Returns seconds to wait, or 0 if the ip may start a run now. Does not record. */
export function ipRetryAfter(ip: string, now = Date.now()) {
  const ts = (starts.get(ip) ?? []).filter((t) => now - t < HOUR);
  starts.set(ip, ts);
  if (ts.length < LIMITS.perIpPerHour) return 0;
  return Math.max(1, Math.ceil((ts[0] + HOUR - now) / 1000));
}
export function recordIpStart(ip: string, now = Date.now()) {
  starts.set(ip, [...(starts.get(ip) ?? []), now]);
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, ts] of starts) if (!ts.some((t) => now - t < HOUR)) starts.delete(ip);
}, 10 * 60_000).unref();

// ---------------------------------------------------------------- SSE connection slots

const sseByIp = new Map<string, number>();
let sseTotal = 0;
/** Reserve a live-stream slot. Returns a release function (idempotent), or null if over the limit. */
export function acquireSse(ip: string): (() => void) | null {
  const mine = sseByIp.get(ip) ?? 0;
  if (mine >= LIMITS.ssePerIp || sseTotal >= LIMITS.sseTotal) return null;
  sseByIp.set(ip, mine + 1);
  sseTotal++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    sseTotal--;
    const n = (sseByIp.get(ip) ?? 1) - 1;
    n <= 0 ? sseByIp.delete(ip) : sseByIp.set(ip, n);
  };
}

// ---------------------------------------------------------------- input validation

const URLISH = /(https?:\/\/|www\.|\b[\w-]+\.(com|net|org|ru|xyz|top|link|click|info|biz|cn|tk)\b)/i;
const PHISHY = /\b(log ?in page|login|log in|password|passcode|sign[ -]?in|bank(ing)?|paypal|credit card|card number|cvv|seed phrase|recovery phrase|private key|wallet|ssn|social security|enter your|verify your account|otp)\b/i;

export type Validated = { ok: true; prompt: string; rivals?: number; idem?: string; chaos?: string } | { ok: false; error: string };
// Control chars, zero-width chars, line/paragraph separators and bidi overrides (written as escapes on purpose).
const CONTROL_CHARS = new RegExp("[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028\\u2029\\u202a-\\u202e\\u2066-\\u2069]", "g");
const CHAOS = new Set(["neon", "cozy", "zen", "toxic"]);

export function validateRunBody(body: unknown): Validated {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "send a JSON object" };
  const b = body as Record<string, unknown>;
  if (typeof b.prompt !== "string") return { ok: false, error: "prompt must be a string" };
  // Strip control characters (incl. newlines/tabs), collapse whitespace.
  const prompt = b.prompt.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
  if (prompt.length < LIMITS.promptMin || prompt.length > LIMITS.promptMax) {
    return { ok: false, error: `prompt must be ${LIMITS.promptMin}-${LIMITS.promptMax} characters` };
  }
  if (URLISH.test(prompt) || PHISHY.test(prompt)) {
    return { ok: false, error: "AI City only builds games. Prompts with links, logins, payments or personal data are refused." };
  }
  let rivals: number | undefined;
  if (b.rivals !== undefined && b.rivals !== null) {
    if (!Number.isInteger(b.rivals) || (b.rivals as number) < 1 || (b.rivals as number) > 4) return { ok: false, error: "rivals must be an integer from 1 to 4" };
    rivals = b.rivals as number;
  }
  let idem: string | undefined;
  if (b.idempotencyKey !== undefined && b.idempotencyKey !== null) {
    if (typeof b.idempotencyKey !== "string" || b.idempotencyKey.length > 100) return { ok: false, error: "idempotencyKey must be a string of at most 100 characters" };
    idem = b.idempotencyKey || undefined;
  }
  const chaos = typeof b.chaos === "string" && CHAOS.has(b.chaos) ? b.chaos : undefined;
  return { ok: true, prompt, rivals, idem, chaos };
}

// ---------------------------------------------------------------- headers

export function appCsp(previewOrigin: string) {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", // React/drei set inline style attributes
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    `frame-src ${previewOrigin}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    "form-action 'self'",
  ].join("; ");
}

export const PREVIEW_CSP =
  "default-src 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; " +
  "connect-src 'none'; form-action 'none'; base-uri 'none'; sandbox allow-scripts; frame-ancestors *";
