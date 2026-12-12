import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "vite";

// Build the downloadable React UI from the docs workspace. Static previews
// use hash links so the handbook needs no SPA fallback for unrelated routes.
const root = resolve(".grain/reader");
const outDir = resolve("public/demo");
mkdirSync(root, { recursive: true });
for (const file of ["index.html", "main.jsx", "style.css"]) {
  copyFileSync("../../examples/vite-hono/" + file, resolve(root, file));
}
writeFileSync(
  resolve(root, "runtime.js"),
  [
    'export { createHashRouter as createRouter } from "react-router";',
    'export const inventory = "/demo/releases.json";',
    'export const apiBase = "/demo/";',
  ].join("\n"),
);
await build({
  root,
  base: "/demo/",
  configFile: false,
  resolve: { dedupe: ["react", "react-dom"] },
  build: { outDir, emptyOutDir: true },
});

const releases = ["build-100", "build-110"];
cpSync("public/sample", resolve(outDir, "catalog"), { recursive: true });
for (const key of releases) {
  execFileSync(
    "cargo",
    [
      "run",
      "--locked",
      "-p",
      "grain-cli",
      "--",
      "fragment",
      "fixtures/" + key + ".json",
      "-o",
      resolve(outDir, key),
    ],
    { stdio: "inherit" },
  );
}
writeFileSync(
  resolve(outDir, "releases.json"),
  JSON.stringify(["catalog", ...releases]),
);
