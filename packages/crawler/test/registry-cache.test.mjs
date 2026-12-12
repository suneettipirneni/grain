import assert from "node:assert/strict";
import test from "node:test";
import { parsePackageMeta } from "@graindocs/model";
import { createFragmentCrawler } from "../src/index.mjs";

const id = { ecosystem: "npm", name: "pkg", version: "1.0.0" };
const entry = { path: "./api", conditions: ["types", "import"] };
const alternate = { path: "./api", conditions: ["types", "require"] };
const target = { path: ["run"], kind: "function", overload: 2, target: "npm:pkg@1.0.0#run", absolute: true };
const alias = { path: ["alias"], target, entry_point: entry };
const compact = {
  index_version: 2, id, language: "typescript", chunks: ["chunks/0123456789abcdef-1.json"],
  strings: ["run", "function", "pkg", "module"],
  symbols: [["run", 0, 1, [0], 1, 47, 2, 0], ["root", 2, 3, [], null, 47, null, 0]],
  entry_points: [entry, alternate],
  exports: [1, [-1, 0], [0, 1], alias],
};

test("registry cache preserves root exports, conditions, overloads, aliases and type-only routes", async () => {
  const { entry_points, ...v1 } = compact;
  const expected = parsePackageMeta({
    ...v1, index_version: 1,
    exports: [1, { path: ["run"], target, entry_point: entry, type_only: true },
      { path: ["run"], target, entry_point: alternate }, alias],
  });
  const meta = "packages/0123456789abcdef-1.json";
  const crawler = createFragmentCrawler({
    format_version: 1, fragment_version: 1, packages: [{ id, meta }],
  }, file => {
    assert.equal(file, meta);
    return JSON.stringify(compact);
  });
  const pkg = await crawler.openPackage(id);
  assert.deepEqual(pkg.meta, expected);
  assert.equal(pkg.lookup(["run"]).length, 0);
  assert.deepEqual(pkg.lookup(["run"], { entryPoint: entry }).map(r => r.export), [expected.exports[1]]);
  assert.deepEqual(pkg.lookup(["run"], { entryPoint: alternate }).map(r => r.export), [expected.exports[2]]);
  assert.deepEqual(pkg.lookup(["alias"], { entryPoint: entry }).map(r => r.export), [alias]);
});

test("registry cache rejects malformed routes and invalid entry-point tables", () => {
  for (const row of [[], [0], [0, 0, 0], [1.5, 0], [-3, 0], [2, 0], [0, 2], [0, -1], [0, 0.5], ["0", 0]]) {
    assert.throws(() => parsePackageMeta({ ...compact, exports: [row] }), /Invalid compact Grain export/);
  }
  for (const entry_points of [undefined, {}, [null], [{}], [{ path: ".", conditions: [0] }]]) {
    assert.throws(() => parsePackageMeta({ ...compact, entry_points }), /Invalid compact Grain entry points/);
  }
  assert.throws(() => parsePackageMeta({ ...compact, index_version: 1 }), /Invalid compact Grain export/);
});
