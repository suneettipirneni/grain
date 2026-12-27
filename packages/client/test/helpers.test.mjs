import assert from "node:assert/strict";
import test from "node:test";
import { sqlite } from "@graindoc/client/sqlite";
import { packageReader, packageView } from "@graindoc/client/helpers";
import { remote, serveQueries } from "@graindoc/client/remote";

const id = { ecosystem: "cargo", name: "demo", version: "1.0.0" };
const entryPoint = { path: "./feature", conditions: ["import"] };
const spec = "cargo:demo@1.0.0";

function model(point = entryPoint) {
  function item(id, parent, extra) {
    return {
      id,
      name: id,
      path: [id],
      parent,
      kind: parent ? "method" : "struct",
      visibility: "public",
      release: "public",
      signature: { text: id },
      documentation: { summary: id, markdown: id },
      ...extra,
    };
  }
  const symbols = [
    item("Root"),
    item("method", "Root"),
    item("arg", "method"),
    item("secret", "Root", { hidden: true }),
    item("preview", "Root", { release: "internal" }),
    item("cycle", "loop"),
    item("loop", "cycle"),
  ];
  const exports = ["Root", "Alias", "preview", "cycle"].map((name) => ({
    path: [name],
    entry_point: point,
    target: { target: name === "Alias" ? "Root" : name },
  }));
  return { format_version: 1, packages: [{ id, language: "rust", symbols, exports }] };
}

test("traverse one entry from a pinned reader, without enumerating the index or widening links", async (t) => {
  const db = await sqlite(":memory:");
  t.after(() => db.close());
  await db.save(model());
  db.pin("guide", [spec]);
  const snapshot = db.snapshot("guide");
  const calls = [];
  const pkg = packageReader(
    {
      package: snapshot.package,
      all(q) {
        calls.push(q);
        return snapshot.all(q);
      },
    },
    id,
    { entryPoint, minimumRelease: "internal" },
  );
  assert.equal(calls.length, 0);
  const groups = await pkg.findExports(["Alias"]);
  assert.equal(groups[0].declarations[0].id, "Root");
  assert.equal(calls.length, 1);
  assert.deepEqual(await pkg.findExports(["preview"]), []);
  assert.deepEqual(
    (await pkg.getExportPaths(["Root", "preview"])).map((row) => row.path),
    [["Root"], ["Alias"]],
  );
  assert.equal((await pkg.getDeclaration("preview")).documentation.summary, "preview");
  assert.equal(await pkg.getDeclaration("secret"), undefined);
  const ids = ["preview", "missing", "secret", "preview"];
  const rows = await pkg.getDeclarations(ids, { select: { signature: { text: true } } });
  const expected = { signature: { text: "preview" } };
  assert.deepEqual(rows, [expected, null, null, expected]);
  assert.deepEqual(await pkg.getChildren("Root", { limit: 1, select: { name: true } }), [{ name: "method" }]);
  assert.deepEqual(
    (await pkg.getChildren("Root")).map((row) => row.id),
    ["method", "preview"],
  );
  assert.deepEqual(
    (await pkg.getAncestors("arg")).map((row) => row.id),
    ["method", "Root"],
  );
  assert.deepEqual(
    (await pkg.getAncestors("arg", { maxDepth: 1 })).map((row) => row.id),
    ["method"],
  );
  assert.deepEqual(
    (await pkg.getAncestors("cycle")).map((row) => row.id),
    [],
  );
  await assert.rejects(pkg.getAncestors("Root", { maxDepth: -1 }), /maxDepth/);
  const body = await pkg.getDeclaration("method");
  assert.deepEqual(await pkg.getChildren(["Root"], { limit: 1, select: true }), [body]);
  assert.deepEqual(await pkg.getDeclarations(["method", "missing", "method"], { select: true }), [
    body,
    null,
    body,
  ]);
  const before = calls.length;
  const targets = await pkg.getSignatureTargets({
    excerpt_references: [{ spelling: "Root", reference: { target: "Root" } }],
    references: [
      { target: "Root" },
      { target: "preview" },
      { target: "secret" },
      { target: "arg", package: { name: "other" } },
    ],
  });
  assert.deepEqual(
    targets.map((row) => row.id),
    ["Root", "preview"],
  );
  assert.equal(calls.length, before + 1);
  assert(calls.every((q) => q.path || q.ids || q.declarations?.ids || q.declarations?.parent));
  assert.equal(await packageReader(snapshot, spec, { entryPoint }).getDeclaration("preview"), undefined);
});

test("index retains aliases, actual entries and metadata without bodies or synthetic chunks", async (t) => {
  const db = await sqlite(":memory:");
  t.after(() => db.close());
  const pkg = packageReader(db, spec);
  assert.equal(await pkg.getPackageIndex(), undefined);
  await db.save(model());
  const index = await pkg.getPackageIndex();
  assert.equal(index.pkg.name, "demo");
  assert.equal(index.language, "rust");
  assert.deepEqual(index.entries, [entryPoint]);
  assert.deepEqual(
    index.exports.map((e) => e.path),
    [["Root"], ["Alias"]],
  );
  assert(!index.declarations.some((d) => "signature" in d || "chunk" in d || d.id === "preview"));
  assert.doesNotThrow(() => structuredClone(index));
  const [match] = await pkg.findExports(["Root"]);
  assert.equal(match.entryPoint, entryPoint.path);
  assert.equal((await pkg.getDeclaration(match.declarations[0].id)).id, "Root");
  assert.deepEqual(await packageReader(db, spec, { entryPoint: "." }).findExports(["Root"]), []);
  const exact = packageReader(db, id, { entryPoint: { path: entryPoint.path, conditions: [] } });
  assert.equal(await exact.getPackage(), undefined);
  await db.save(model({ path: entryPoint.path, conditions: [] }));
  await assert.rejects(pkg.getPackageIndex(), /Multiple saved packages/);
  assert.deepEqual((await pkg.findExports(["Root"])).map(row => row.conditions), [["import"], []]);
  await assert.rejects(pkg.getDeclaration("Root"), /Ambiguous/);
  assert.deepEqual((await exact.getPackage()).entries, [{ path: entryPoint.path, conditions: [] }]);
  await db.remove(spec);
  const empty = model();
  empty.packages[0].exports = [];
  await db.save(empty);
  assert.deepEqual((await pkg.getPackageIndex()).exports, []);
  assert.deepEqual((await pkg.getPackageIndex()).entries, []);
  assert.equal((await pkg.getDeclaration("Root")).id, "Root");
});

test("a helper issues the same registered AQL plan and cannot widen a remote read", async (t) => {
  const db = await sqlite(":memory:");
  t.after(() => db.close());
  await db.save(model());
  const select = { id: true };
  const query = db
    .package(spec, entryPoint)
    .declarations.where({ ids: ["Root"] })
    .select(select);
  const serve = serveQueries(db, { root: query });
  const client = remote("https://test.invalid/", { root: query }, (url) => serve(new Request(url)));
  const pkg = packageReader(client, spec, { entryPoint });
  assert.deepEqual(await pkg.getDeclarations(["Root"], { select }), await db.all(query));
  await assert.rejects(pkg.getDeclaration("Root"), /Unregistered/);
});

test("article reads project members and agree with local navigation", async t => {
  const db = await sqlite(":memory:");
  t.after(() => db.close());
  const data = model();
  const pkg = data.packages[0];
  pkg.symbols.push({ ...pkg.symbols[0], id: "Other", name: "Other", path: ["Other"], kind: "enum" });
  pkg.exports.push({ entry_point: entryPoint, path: ["Alias"], target: { target: "Other" } });
  await db.save(data);
  const reader = packageReader(db, spec, { entryPoint, minimumRelease: "public" });
  const article = await reader.getArticle("Root");
  assert.equal(article.status, "found");
  assert.deepEqual(article.members.map(row => row.id), ["method"]);
  assert.deepEqual(article.members[0].documentation, { summary: "method" });
  assert.equal(await reader.getArticle("Missing"), undefined);
  const ambiguous = await reader.getArticle("Alias");
  assert.equal(ambiguous.status, "ambiguous");
  const view = packageView(await reader.getPackageIndex(), { article });
  assert.deepEqual(view.find("Alias"), ambiguous);
  assert.equal(await view.symbol("Root"), article.declaration);
  assert.equal((await reader.getArticle({ path: ["Alias"], id: "Root" })).declaration.id, "Root");
  assert.deepEqual((await reader.getPreviews(["Root", "secret", "missing", "Root"])).map(x => x?.id),
    ["Root", undefined, undefined, "Root"]);
  assert.throws(() => reader.getPreviews(Array(49).fill("Root")), /48/);
  await assert.rejects(reader.getArticle({ id: "Root", overload: 0 }), /positive/);
});

test("ancestry and overrides share projected reads and terminate cycles", async t => {
  const db = await sqlite(":memory:");
  t.after(() => db.close());
  const data = model();
  const pkg = data.packages[0];
  const [root, method] = pkg.symbols;
  function heritage(target) {
    return [{ kind: "extends", type: { text: target, references: [
      { span: [0, target.length], spelling: target, reference: { target } },
    ] } }];
  }
  root.kind = "class";
  root.signature.heritage = heritage("Base");
  pkg.symbols.push(
    { ...root, name: "Base", id: "Base", path: ["Base"], signature: { text: "Base", heritage: heritage("Root") } },
    { ...method, id: "original", parent: "Base" },
  );
  await db.save(data);
  const reader = packageReader(db, spec, { entryPoint });
  const reads = t.mock.method(reader, "getDeclarations");
  const article = await reader.getArticle("Root");
  assert.equal(article.members[0].overrides, "Base");
  assert.equal(article.ancestry[0].reference.target, "Base");
  assert.deepEqual(article.ancestry[0].children, []);
  assert.equal(reads.mock.calls.filter(call => call.arguments[0].includes("Base")).length, 1);
});
