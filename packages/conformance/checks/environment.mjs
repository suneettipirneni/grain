import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve as absolute } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const require = createRequire(import.meta.url);

export function environment() {
  const work = mkdtempSync(join(tmpdir(), "grain-conformance-"));
  const target = absolute(root, process.env.CARGO_TARGET_DIR ?? "target");
  const bin = process.env.GRAIN_BIN ?? join(target, "debug", process.platform === "win32" ? "grain.exe" : "grain");
  const path = key => join(work, key);
  const read = key => readFileSync(path(key), "utf8");
  const json = key => JSON.parse(read(key));
  const write = (key, value) => writeFileSync(path(key), JSON.stringify(value));
  function run(args, expected = 0) {
    // Site reports include the absolute inputs of every task. A deep worktree
    // can exceed Node's default 1 MiB limit even for the small API fixture.
    const result = spawnSync(bin, args, { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    if (result.error) throw result.error;
    if (result.status !== expected) {
      throw new Error(`grain ${args.join(" ")} exited ${result.status}, expected ${expected}\n${result.stderr}`);
    }
    return result;
  }
  const state = new Map();
  function memo(key, produce) {
    if (!state.has(key)) {
      try {
        state.set(key, { value: produce() });
      } catch (error) {
        state.set(key, { error });
      }
    }
    const stored = state.get(key);
    if (stored.error) throw stored.error;
    return stored.value;
  }
  function rust() {
    return memo("rust", () => {
      run(["extract", "--manifest-path", "fixtures/rust-api/Cargo.toml", "--offline", "--graph", path("cargo.json"), "-o", path("rust.json")]);
      return json("rust.json").packages[0];
    });
  }
  const compiler = () => process.env.GRAIN_TYPESCRIPT ?? dirname(require.resolve("grain-typescript/package.json"));
  function typescript() {
    return memo("typescript", () => {
      run(["extract-typescript", "--manifest", "fixtures/npm/widget/package.json", "--typescript", compiler(), "-o", path("typescript.json")]);
      return json("typescript.json").packages[0];
    });
  }
  function resolve(manager) {
    return memo(manager, () => {
      const project = manager === "cargo" ? "rust-api" : manager;
      run(["resolve", manager, join("fixtures", project), "--offline", "-o", path(`${manager}-resolved.json`)]);
      return json(`${manager}-resolved.json`);
    });
  }
  const scope = "cargo:grain-fixture@1.2.3=npm:grain-npm-client@1.0.0";
  function combined() {
    return memo("combined", () => {
      rust();
      typescript();
      resolve("npm");
      run(["link", path("rust.json"), path("typescript.json"), "--graph", path("npm-resolved.json"), "--scope", scope, "-o", path("combined.json")]);
      return json("combined.json");
    });
  }
  return {
    root, bin, run, path, read, write, json, memo, rust, typescript, resolve, combined, scope, compiler,
    close: () => rmSync(work, { recursive: true, force: true }),
  };
}

export function symbol(pkg, name, kind) {
  return pkg.symbols.find(item => item.name === name && (kind === undefined || kind === item.kind));
}

export function target(pkg, path) {
  return pkg.exports.find(exported => exported.path.join(".") === path)?.target?.target;
}
