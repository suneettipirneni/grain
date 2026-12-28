import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";


const require = createRequire(resolve("package.json"));
const manifest = require("./package.json");
if (!["@graindoc/server", "@graindoc/reference"].includes(manifest.name))
  throw Error("Run this script from the server or reference package");
// Stage only the public entry points and their transitive imports. The staging
// directory resolves against this package's dependencies, independent of each app.
for (const dir of [".build", "dist"])
  rmSync(dir, { recursive: true, force: true });
const seen = new Set();
function stage(path) {
  if (seen.has(path)) return;
  seen.add(path);
  const source = join("../..", path);
  const asset = /\.(css|json)$/.test(path);
  const file = join(asset ? "dist" : ".build", path);
  mkdirSync(dirname(file), { recursive: true });
  let text = readFileSync(source, "utf8");
  // Give emitted ES modules explicit extensions for Node and browser bundlers.
  text = text.replace(
    /((?:from\s+|import\(|@import\s+|new URL\()["'])(\.\.?\/[^"']+)(["'])/g,
    (_, before, spec, after) => {
      // NodeNext sources spell relative TypeScript imports with a .js extension.
      const source = spec.replace(/\.js$/, "");
      const base = join(dirname(path), source);
      const suffix = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].find(
        (ext) =>
          existsSync(join("../..", base + ext)) &&
          /\.(tsx?|css|json)$/.test(base + ext),
      );
      if (suffix == null) throw Error("Unresolved " + spec + " in " + path);
      stage(base + suffix);
      return before + (source + suffix).replace(/\.tsx?$/, ".js") + after;
    },
  );
  writeFileSync(file, text);
  if (path.endsWith(".json")) cpSync(file, join(".build", path));
}
for (const entry of Object.values(manifest.exports)) {
  if (typeof entry !== "string" || !entry.startsWith("./dist/")) continue;
  const path = entry.slice("./dist/".length);
  if (path.endsWith(".wasm")) continue;
  const source = path.replace(/\.js$/, ".ts");
  stage(existsSync(join("../..", source)) ? source : source + "x");
}
execFileSync(
  process.execPath,
  [require.resolve("typescript/bin/tsc"), "-p", "tsconfig.build.json"],
  { stdio: "inherit" },
);
cpSync(
  resolve(
    process.env.CARGO_TARGET_DIR ?? "../../target",
    "wasm32-wasip1/release/grain_registry_worker.wasm",
  ),
  "dist/worker.wasm",
);

if (manifest.name === "@graindoc/server") {
  const { compiler } = await import(pathToFileURL(resolve(manifest.exports["./build"])));
  writeFileSync("dist/compiler.js", `export const compiler = ${JSON.stringify(compiler)};\n`);
}
