// Artifacts. The host collects exactly four files by name (no archives, so no path traversal),
// computes a SHA-256 digest over them, and derives a single self-contained play.html.
// The test report records the digest; the arcade and the play link serve that same digest.
import { createHash } from "node:crypto";
import type { Machine } from "./machines.ts";

export const BUNDLE_FILES = ["index.html", "style.css", "game.js", "main.js"] as const;
const MAX_FILE_BYTES = 256 * 1024;

export interface Bundle {
  digest: string;                      // 64 hex chars
  files: Record<string, string>;
  playHtml: string;
  bytes: number;
}

export function digestOf(files: Record<string, string>) {
  const h = createHash("sha256");
  for (const name of BUNDLE_FILES) {
    const body = files[name] ?? "";
    h.update(`${name}\0${Buffer.byteLength(body)}\0`).update(body);
  }
  return h.digest("hex");
}

export function makeBundle(files: Record<string, string>): Bundle {
  for (const name of BUNDLE_FILES) {
    if (typeof files[name] !== "string") throw new Error(`missing ${name}`);
    if (Buffer.byteLength(files[name]) > MAX_FILE_BYTES) throw new Error(`${name} is larger than ${MAX_FILE_BYTES} bytes`);
  }
  return { digest: digestOf(files), files, playHtml: inline(files),
           bytes: BUNDLE_FILES.reduce((n, f) => n + Buffer.byteLength(files[f]), 0) };
}

export async function collect(machine: Machine, dir: string): Promise<Bundle> {
  const files: Record<string, string> = {};
  for (const name of BUNDLE_FILES) {
    const bytes = await machine.download(`${dir}/${name}`);
    if (!bytes) throw new Error(`${name} was not produced`);
    files[name] = new TextDecoder().decode(bytes);
  }
  return makeBundle(files);
}

/** One HTML file: CSS inlined, game.js provided through an import map, main.js inlined as a module. */
function inline(files: Record<string, string>) {
  const gameUrl = `data:text/javascript;base64,${Buffer.from(files["game.js"]).toString("base64")}`;
  const importMap = `<script type="importmap">${JSON.stringify({ imports: { "./game.js": gameUrl } })}</script>`;
  const safeMain = files["main.js"].replaceAll("</script", "<\\/script");
  let html = files["index.html"];
  html = html.replace(/<link[^>]+href=["']\.?\/?style\.css["'][^>]*>/i, `<style>\n${files["style.css"]}\n</style>`);
  html = html.replace(/<script[^>]+src=["']\.?\/?main\.js["'][^>]*>\s*<\/script>/i, () => `<script type="module">\n${safeMain}\n</script>`);
  if (!html.includes(gameUrl.slice(0, 40))) {
    html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => `${m}\n${importMap}`) : importMap + html;
  }
  return html;
}
