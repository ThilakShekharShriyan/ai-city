// Tolerant .env loader: accepts `KEY = value`, quotes, any key case, ARCHIL_LOCATION as an alias for
// ARCHIL_REGION, and short region names like `us-east-1` (Archil's IDs are `aws-us-east-1`).
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const envFile = resolve(import.meta.dirname, "../.env");
if (existsSync(envFile)) {
  for (const raw of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const i = line.indexOf("=");
    const key = line.slice(0, i).trim().replace(/^export\s+/, "").toUpperCase();
    let value = line.slice(i + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

if (!process.env.ARCHIL_REGION && process.env.ARCHIL_LOCATION) process.env.ARCHIL_REGION = process.env.ARCHIL_LOCATION;
if (process.env.ARCHIL_REGION) {
  let r = process.env.ARCHIL_REGION.trim().toLowerCase();
  if (/^(us|eu)-[a-z]+-\d$/.test(r)) r = `aws-${r}`;
  process.env.ARCHIL_REGION = r;
}
// An empty ANTHROPIC_API_KEY would shadow an `ant auth login` profile.
if (process.env.ANTHROPIC_API_KEY === "") delete process.env.ANTHROPIC_API_KEY;
if (process.env.ARCHIL_API_KEY && !process.env.ARCHIL_API_KEY.startsWith("key-")) {
  console.warn("[env] ARCHIL_API_KEY usually starts with key-");
}
