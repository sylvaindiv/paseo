import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export function timed(label, action) {
  const started = performance.now();
  return Promise.resolve()
    .then(action)
    .finally(() =>
      console.log(`[local build] ${label}: ${((performance.now() - started) / 1000).toFixed(1)} s`),
    );
}

export function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function outputDigest(directory, excluded = []) {
  const hash = createHash("sha256");
  function visit(base, prefix = "") {
    for (const entry of readdirSync(base, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const file = join(base, entry.name);
      const name = prefix + entry.name;
      if (excluded.includes(name)) continue;
      if (entry.isDirectory()) visit(file, name + "/");
      else if (entry.isFile()) {
        hash.update(JSON.stringify([name, statSync(file).mode, digest(readFileSync(file))]));
      } else throw new Error(`Unexpected build output: ${file}`);
    }
  }
  visit(directory);
  return hash.digest("hex");
}
