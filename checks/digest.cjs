// node digest.cjs <bundleDir> → prints the bundle digest, computed exactly like server/bundle.ts digestOf().
// Runs inside the lab and the arcade against files read through the warehouse mount, so each building
// independently confirms it is testing the bytes the orchestrator published.
const fs = require("fs");
const crypto = require("crypto");
const dir = process.argv[2];
const h = crypto.createHash("sha256");
for (const name of ["index.html", "style.css", "game.js", "main.js"]) {
  const body = fs.readFileSync(`${dir}/${name}`);
  h.update(`${name}\0${body.length}\0`);
  h.update(body);
}
console.log(h.digest("hex"));
