import assert from "node:assert/strict";
import test from "node:test";
import { parsePackageMeta } from "@graindoc/model";
import { createFragmentCrawler, createPackageView } from "../src/index.mjs";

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

test("a standalone package loads no chunks for traversal and retries failed reads", async () => {
  let calls = 0;
  const view = createPackageView(compact, index => {
    assert.equal(index, 0);
    calls++;
    throw Error("unavailable");
  });
  const [entry] = view.lookup(["run"], { entryPoint: alternate });
  const id = entry.symbol.id;
  const node = view.resolve("alias", { entryPoint: compact.entry_points[0] });
  assert.equal(node.name, "run");
  assert.equal(node.kind, "function");
  assert.equal(node.id, id);
  assert.equal(node.parent.children[0], node);
  assert.deepEqual([...node.walk()].map(child => child.name), ["run"]);
  assert.equal(view.resolve(["run"], { entryPoint: alternate, overload: 2 }).id, id);
  assert.equal(view.resolve("run", { entryPoint: alternate, overload: 1 }), undefined);
  assert.equal(view.resolve("run", { entryPoint: alternate, kind: "class" }), undefined);
  assert.equal(view.resolve("missing"), undefined);
  assert.equal(view.summary(id).name, "run");
  assert.equal(await view.symbol("missing"), undefined);
  assert.equal(calls, 0);
  assert.equal("load" in node, false);
  const first = view.symbol(node.id);
  assert.equal(first, view.symbol(id));
  await assert.rejects(first, /unavailable/);
  await assert.rejects(view.symbol(id), /unavailable/);
  assert.equal(calls, 2);
  assert.throws(() => createPackageView({}, () => []), /metadata/);
});

test("resolve filters overloads and leaves ambiguous exports to lookup", () => {
  const meta = parsePackageMeta(compact);
  const first = meta.symbols[0];
  const second = { ...first, id:first.id+"-other", overload:3 };
  const item = {path:["run"], target:{target:first.id}};
  const view = createPackageView({
    ...meta, symbols:[...meta.symbols,second],
    exports:[item, {...item,target:{target:second.id}}, {...item,path:["Scope","run"]}, {...item,path:["Scope.run"],target:{target:second.id}}]
  }, () => assert.fail("unexpected declaration read"));
  assert.equal(view.resolve("run"),undefined);
  assert.equal(view.lookup(["run"]).length,2);
  assert.equal(view.resolve("run",{overload:3}).id,second.id);
  assert.equal(view.resolve(["Scope","run"]).id,first.id);
  assert.equal(view.resolve("Scope.run").id,second.id);
});
