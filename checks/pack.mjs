// node pack.mjs <suite.mjs>... → prints {"<name>": "<source>", ...} on stdout.
// Runs OUTSIDE the permission sandbox, so the hidden suites reach the test runner over stdin and the
// runner (which also imports the untrusted game) never has read access to /work/hidden.
import { readFileSync, existsSync } from "node:fs";

const out = {};
for (const p of process.argv.slice(2)) {
  if (!existsSync(p)) continue;
  const parts = p.split("/");
  let name = parts.pop().replace(/\.(test\.)?mjs$/, "");
  if (name === "suite") name = parts.pop() ?? name;
  out[name] = readFileSync(p, "utf8");
}
process.stdout.write(JSON.stringify(out));
