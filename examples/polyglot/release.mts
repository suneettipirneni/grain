import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { verify } from "./check.mts";

// A release replaces the entire published snapshot. Generate in a new location
// so that removals cannot leave stale pages and failures cannot affect readers.
const root = import.meta.dirname;
const builds = join(root, ".grain/releases");
mkdirSync(builds, { recursive: true });
const stage = mkdtempSync(join(builds, "shop-"));
const config = join(stage, "graindoc.json");
writeFileSync(
  config,
  JSON.stringify({
    extends: relative(stage, join(root, "graindoc.json")),
    outputs: {
      model: { path: "./shop.json" },
      markdown: { path: "./reference" },
      fragments: { path: "./api" },
    },
  }),
);
execFileSync(process.env.GRAIN_BIN || "graindoc", ["--config", config], {
  stdio: ["ignore", 2, 2],
});
verify(stage);
console.log(stage);
