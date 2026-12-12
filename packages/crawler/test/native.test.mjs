import assert from "node:assert/strict";
import test from "node:test";
import { createFragmentCrawler } from "@graindocs/crawler";
import { createNativeFragmentCrawler } from "@graindocs/crawler/native";

const addon = process.env.GRAIN_CRAWLER_NATIVE;
const native = addon ? test : test.skip;
const id = { ecosystem: "npm", name: "pkg", version: "1.0.0" };
const chunk = "chunks/0000000000000001-0.json";
const meta = "packages/0000000000000002-0.json";
const manifest = { format_version: 1, fragment_version: 1, packages: [{ id, meta }] };
const entry = { path: "./api", conditions: ["import", "types"] };
const alias = { entry_point: entry, path: ["alias"], target: { target: "npm:pkg@1.0.0#run" } };
const index = {
  index_version: 2, id, language: "typescript", chunks: [chunk],
  strings: ["run", "function", "pkg", "module", "💡", "property"],
  symbols: [
    ["run", 0, 1, [0], 1, 47, 2, 0],
    ["root", 2, 3, [], null, 47, null, 0],
    ["member", 4, 5, [0, 4], 0, 43, null, 0],
    ["hidden", 0, 1, [0], null, 63, null, 0],
    ["child", 4, 5, [0, 4], 3, 47, null, 0],
    ["cycle1", 0, 1, [0], 6, 47, null, 0],
    ["cycle2", 0, 1, [0], 5, 47, null, 0],
  ],
  entry_points: [entry, { path: "./api", conditions: ["require"] },
    { path: "./api", conditions: ["types", "import", "types"] }, { path: "." }],
  exports: [1, [-1, 0], [0, 1], [2, 2], alias, [0, 3], 3, 4, 5, 6,
    { ...alias, glob: true }, { ...alias, release: "alpha" },
    { path: ["outside"], target: { url: "https://example.org/" } }],
  diagnostics: [{ code: "test", severity: "warning", message: "💡" }],
  extensions: { custom: true },
};
const files = data => async file => {
  assert.equal(file, meta);
  return Buffer.from(JSON.stringify(data));
};
const open = data => createNativeFragmentCrawler(manifest, files(data), addon).openPackage(id);

native("Node-API and JS agree on all routes, release filters, metadata and type references", async () => {
  const { entry_points, ...v1 } = index;
  for (const data of [index, { ...v1, index_version: 1, exports: [1, -1, 2, alias] }]) {
    const js = await createFragmentCrawler(manifest, async () => data).openPackage(id);
    const rust = await open(data);
    for (const minimumRelease of ["public", "beta", "alpha", "internal"]) {
      assert.deepEqual(rust.entryPoints({ minimumRelease }), js.entryPoints({ minimumRelease }));
      for (const entryPoint of [undefined, { path: "." }, { path: "./api" }, ...entry_points]) {
        const opts = { minimumRelease, entryPoint };
        for (const path of [[], ["run"], ["alias"], ["run", "💡"], ["missing"]]) {
          assert.deepEqual(rust.lookup(path, opts), js.lookup(path, opts));
          assert.deepEqual(rust.children(path, opts), js.children(path, opts));
        }
        for (const maxDepth of [0, 1, Infinity]) {
          assert.deepEqual([...rust.walk({ ...opts, maxDepth })], [...js.walk({ ...opts, maxDepth })]);
        }
        assert.deepEqual(rust.exportsOf(alias.target.target, opts), js.exportsOf(alias.target.target, opts));
      }
    }
    for (const symbol of js.meta.symbols) {
      assert.deepEqual(rust.summary(symbol.id), symbol);
      assert.deepEqual(rust.membersOf(symbol.id), js.membersOf(symbol.id));
    }
    assert.deepEqual(rust.meta, js.meta);
    assert.equal(rust.summary("missing"), undefined);
    assert.equal(await rust.symbol("missing"), undefined);
    const signature = { text: "run", excerpt_references: [{ spelling: "run", reference: alias.target }] };
    assert.deepEqual(rust.resolveSignature(signature), js.resolveSignature(signature));
    assert.deepEqual(rust.resolveExcerpt("run", { entryPoint: entry }), js.resolveExcerpt("run", { entryPoint: entry }));
  }
});

native("native validation rejects bad ordinals, duplicate symbols, mismatched coordinates and unsafe paths", async () => {
  for (const row of [[0, 4], [-8, 0], [0.2, 0], [0], [0, 1, 2], {}]) {
    await assert.rejects(open({ ...index, exports: [row] }));
  }
  for (const [field, invalid] of [[1, 6], [2, 6], [3, [6]], [4, 7], [5, 64], [7, 1]]) {
    const data = structuredClone(index);
    data.symbols[0][field] = invalid;
    await assert.rejects(open(data));
  }
  await assert.rejects(open({ ...index, chunks: ["../private.json"] }));
  await assert.rejects(open({ ...index, symbols: [...index.symbols, index.symbols[0]] }));
  await assert.rejects(open({ ...index, id: { ...id, name: "other" } }));
});

native("concurrent native opens and lazy chunk loads share work and retry failed reads", async () => {
  const symbol = { id: alias.target.target, name: "run", kind: "function", path: ["run"],
    release: "public", visibility: "public", signature: { text: "run()" }, documentation: { markdown: "", summary: "" } };
  let attempts = 0;
  let chunks = 0;
  const crawler = createNativeFragmentCrawler(manifest, async file => {
    if (file === meta) return Buffer.from(++attempts === 1 ? '{"index_version":' : JSON.stringify(index));
    assert.equal(file, chunk);
    if (++chunks === 1) throw new Error("read failed");
    return Buffer.from(JSON.stringify([symbol]));
  }, addon);
  await assert.rejects(crawler.openPackage(id));
  const [a,b] = await Promise.all([crawler.openPackage(id), crawler.openPackage(id)]);
  assert.equal(a,b);
  assert.equal(attempts,2);
  assert.equal(chunks,0);
  await assert.rejects(a.symbol(symbol.id), /read failed/);
  const results = await Promise.all([a.symbol(symbol.id), b.symbol(symbol.id)]);
  assert.deepEqual(results, [symbol,symbol]);
  assert.equal(chunks,2);
});

native("adaptive loading preserves conditioned routes and isolates returned member lists", async () => {
  for (const data of [index, { ...index, strings: [...index.strings, "x".repeat(270000)] }]) {
    const view = await createNativeFragmentCrawler(manifest, files(data), addon, { adaptive: true }).openPackage(id);
    const members = view.membersOf(alias.target.target);
    assert.equal(members.length, 1);
    members.pop();
    assert.equal(view.membersOf(alias.target.target).length, 1);
    assert.deepEqual(view.membersOf("missing"), []);
    assert.equal(view.lookup(["run"], { entryPoint: entry }).length, 1);
    assert.equal(view.lookup(["run"], { entryPoint: { path: "./api" } }).length, 2);
  }
});
