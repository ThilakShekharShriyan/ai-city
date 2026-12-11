// node pack.mjs --nonce=<hex> <suite.mjs>...  → prints {"nonce": "...", "suites": {"<name>": "<source>", ...}} on stdout.
// Runs OUTSIDE the permission sandbox, so the hidden suites reach the test runner over stdin and the
// runner (which also imports the untrusted game) never has read access to /work/hidden.
import { readFileSync, existsSync } from "node:fs";

const nonce = process.argv.find((a) => a.startsWith("--nonce="))?.slice(8) ?? "";
const suites = {};
for (const p of process.argv.slice(2).filter((a) => !a.startsWith("--"))) {
  if (!existsSync(p)) continue;
  const parts = p.split("/");
  let name = parts.pop().replace(/\.(test\.)?mjs$/, "");
  if (name === "suite") name = parts.pop() ?? name;
  suites[name] = readFileSync(p, "utf8");
}
process.stdout.write(JSON.stringify({ nonce, suites }));
