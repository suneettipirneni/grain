import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const target = "wasm32-unknown-unknown";
execFileSync(
  "cargo",
  [
    "rustc",
    "--locked",
    "-p",
    "grain-aql",
    "--release",
    "--target",
    target,
    "--",
    "-Cstrip=symbols",
    "-Copt-level=z",
    "-Clink-arg=-zstack-size=65536",
  ],
  { stdio: "inherit" },
);
const bytes = readFileSync(
  resolve(process.env.CARGO_TARGET_DIR ?? "../../target", target, "release/grain_aql.wasm"),
);
mkdirSync("dist", { recursive: true });
// Workers require a static module import. Other runtimes can compile the same
// bytes on first execution without a fetch or a filesystem dependency.
writeFileSync("dist/aql.wasm", bytes);
writeFileSync(
  "dist/module.mjs",
  `let compiled;
export function moduleForQuery() {
  return compiled ??= new WebAssembly.Module(Uint8Array.from(atob("${bytes.toString("base64")}"), c => c.charCodeAt(0)));
}
`,
);
