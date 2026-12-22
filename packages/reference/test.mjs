import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import manifest from "./package.json" with { type: "json" };

test("all public imports are compiled and have types", async () => {
  for (const [name, file] of Object.entries(manifest.exports)) {
    assert.ok(existsSync(file), file);
    if (!file.endsWith(".js")) continue;
    assert.ok(existsSync(file.replace(/\.js$/, ".d.ts")), file);
    await import(manifest.name + name.slice(1));
  }
  for (const file of readdirSync("dist", { recursive: true })) {
    assert.doesNotMatch(file, /(?<!\.d)\.tsx?$|\.rs$/);
    if (file.endsWith(".js")) assert.doesNotMatch(readFileSync("dist/" + file, "utf8"), /from ["']react-router["']/);
  }
});

test("the precompiled WASI module exports the reference ABI", () => {
  const wasm = new WebAssembly.Module(readFileSync(manifest.exports["./worker.wasm"]));
  const names = WebAssembly.Module.exports(wasm).map(({ name }) => name);
  for (const name of ["memory", "reserve", "generate"]) assert.ok(names.includes(name));
});
