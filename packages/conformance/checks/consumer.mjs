import { Reference } from "@graindoc/model/reference";
import { packageReader } from "@graindoc/client/helpers";
import { sqlite } from "@graindoc/client/sqlite";
import assert from "node:assert/strict";
import { createCrawler } from "@graindoc/crawler";
import { parseApiModel } from "@graindoc/model";

export const checks = {
  "reference-parser": async env => {
    const db = await sqlite(":memory:");
    try {
      await db.save(env.combined());
      const ref = new Reference("npm:@grain/widget@2.3.4#(make:2)");
      const reader = packageReader(db, ref.package);
      const groups = await reader.findExports(ref.path);
      const choices = groups.flatMap(group => group.declarations);
      assert.equal(choices.length, 2);
      assert.equal(choices.filter(item => item.overload === ref.overload).length, 1);
      assert.deepEqual(ref.parent.child("make.2").path, ["make.2"]);
      assert.equal(Reference.parse("make..2"), null);
    } finally {
      db.close();
    }
  },
  "stored-traversal": async env => {
    const db = await sqlite(":memory:");
    try {
      await db.save(env.combined());
      const spec = "cargo:grain-fixture@1.2.3";
      const pkg = packageReader(db, spec);
      const groups = await pkg.findExports(["Public"]);
      const ids = groups.flatMap(group => group.declarations.map(item => item.id));
      assert(ids.length);
      const fields = { id: true, name: true, kind: true };
      const children = await pkg.getChildren(ids, { select: fields });
      assert(children.some(row => row.kind === "field"));
      assert.deepEqual(children, await db.all(db.package(spec).declarations.where({ parent: ids }).select(fields)));
    } finally {
      db.close();
    }
  },
  "stored-release-policy": async env => {
    const db = await sqlite(":memory:");
    try {
      const input = structuredClone(env.combined());
      const pkg = input.packages.find(p => p.id.name === "grain-fixture" && p.id.ecosystem === "cargo");
      const owner = pkg.symbols.find(row => row.name === "Inner" && row.visibility === "public");
      owner.release = "internal";
      await db.save(input);
      const api = db.package("cargo:grain-fixture@1.2.3", { allEntries: true });
      const ids = [owner.id];
      assert.deepEqual(await db.all(api.declarations.where({ ids }).select()), [null]);
      const rows = await db.all(api.declarations.where({ ids, minimumRelease: "internal" }).select({ id: true }));
      assert.deepEqual(rows, [{ id: owner.id }]);
      assert.deepEqual(await db.all(api.exports.where({ ids }).select({ path: true })), []);
    } finally {
      db.close();
    }
  },
  "stored-children": async env => {
    const db = await sqlite(":memory:");
    try {
      const spec = "cargo:grain-fixture@1.2.3";
      await db.save(env.combined());
      db.pin("release", [spec]);
      const reader = db.snapshot("release");
      const api = reader.package(spec);
      const fields = { id: true, children: { name: true, kind: true } };
      const aliases = await reader.all(api.exports.where({ path: ["Public"] }).select({ declarations: fields }));
      const [owner] = aliases[0].declarations;
      const matches = await reader.all(api.declarations.where({ name: "Inner" }).select(fields));
      assert.deepEqual(matches.find(row => row.id === owner.id), owner);
      assert(owner.children.some(row => row.kind === "field"));
      assert(!owner.children.some(row => row.name === "into_inner"));
    } finally {
      db.close();
    }
  },
  "stored-declarations": async env => {
    const db = await sqlite(":memory:");
    try {
      const spec = "cargo:grain-fixture@1.2.3";
      await db.save(env.combined());
      db.pin("guide", [spec]);
      const snapshot = db.snapshot("guide");
      const pkg = snapshot.package(spec);
      const [binding] = await snapshot.all(pkg.exports.where({ path: ["Public"] }).select({ declarations: { id: true } }));
      const id = binding.declarations[0].id;
      const ids = [id, "missing", id];
      const rows = await snapshot.all(pkg.declarations.where({ ids }).select({ name: true }));
      assert.deepEqual(rows, [{ name: "Inner" }, null, { name: "Inner" }]);
      const paths = await snapshot.all(pkg.exports.where({ ids }).select({ path: true }));
      assert(paths.some(row => row.path.join(".") === "Public"));
      const children = await snapshot.all(pkg.declarations.where({ parent: id }).select({ name: true, kind: true }));
      assert(children.some(row => row.kind === "field"));
      // Rust associates the method with an impl block, but exports it under Public.
      assert(!children.some(row => row.name === "into_inner"));
      const routes = await snapshot.all(pkg.exports.where({ parent: ["Public"] }).select({ path: true }));
      assert(routes.some(row => row.path[1] === "into_inner"));
      const outside = snapshot.package("@grain/widget@2.3.4");
      assert.deepEqual(await snapshot.all(outside.select({ entries: true })), []);
    } finally {
      db.close();
    }
  },
  "stored-aql": async env => {
    const db = await sqlite(":memory:");
    try {
      await db.save(env.combined());
      const symbol = (spec, path) => db.package(spec).exports.where({ path }).select({
        declarations: { name: true, signature: { text: true } },
      });
      const rust = await db.all(symbol("cargo:grain-fixture@1.2.3", ["Public"]));
      assert.equal(rust[0].declarations[0].name, "Inner");
      const ts = await db.all(symbol("@grain/widget@2.3.4", ["make"]));
      assert.equal(ts.flatMap(row => row.declarations).length, 2);
    } finally {
      db.close();
    }
  },
  "consumer-parse": env => {
    env.combined();
    const model = parseApiModel(env.read("combined.json"));
    assert.equal(model.packages.length, 2);
    assert.throws(() => parseApiModel({ ...model, format_version: 2 }), /Unsupported Grain format/);
    const malformed = structuredClone(model);
    malformed.packages[0].symbols[0].signature = undefined;
    assert.throws(() => parseApiModel(malformed), /Invalid symbol/);
  },
  "consumer-crawl": env => {
    const crawler = createCrawler(env.combined());
    const coordinate = "cargo:grain-fixture@1.2.3";
    const [publicAlias] = crawler.lookup(coordinate, ["Public"]);
    assert.equal(publicAlias.symbol.name, "Inner");
    assert.equal(crawler.exportsOf(publicAlias.symbol.id)[0].export.path[0], "Public");
    assert.ok(crawler.children(coordinate, ["Public"]).some(item => item.symbol?.name === "into_inner"));
    const [make] = crawler.lookup(coordinate, ["make"]);
    const link = make.symbol.documentation.links.find(link => link.label === "the JavaScript widget");
    assert.equal(crawler.resolve(link.reference).name, "Widget");
    assert.equal(crawler.lookup("npm:@grain/widget@2.3.4", ["make"]).length, 2);
    assert.equal(crawler.lookup(coordinate, ["preview"]).length, 0);
    assert.equal(crawler.lookup(coordinate, ["preview"], { minimumRelease: "beta" }).length, 1);
    assert.ok([...crawler.walk(coordinate)].length > 1);
  },
};
