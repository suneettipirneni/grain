import assert from "node:assert/strict";
import test from "node:test";
import { createCrawler } from "../src/index.mjs";

test("consecutive entry points retain condition sets, export order and root aliases", () => {
  const id = { ecosystem: "npm", name: "pkg", version: "1.0.0" };
  const source = [
    undefined, { path: "." },
    { path: "./api", conditions: ["types", "import"] },
    { path: "./api", conditions: ["types", "import"] },
    { path: "./api", conditions: ["types", "require"] },
    { path: "./other", conditions: ["types", "require"] },
    { path: "./api", conditions: ["import", "types", "import"] },
    undefined,
  ];
  const exports = source.map((entry_point, i) => ({ entry_point, path: [String(i)], target: {} }));
  const api = createCrawler({
    format_version: 1, packages: [{ id, language: "typescript", symbols: [], exports }],
  });
  const names = entryPoint => api.children(id, [], { entryPoint }).map(e => e.export.path[0]);
  assert.deepEqual(names(), ["0", "1", "7"]);
  assert.deepEqual(names(source[2]), ["2", "3", "6"]);
  assert.deepEqual(names(source[4]), ["4"]);
  assert.deepEqual(names(source[5]), ["5"]);
});
