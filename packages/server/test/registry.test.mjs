import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { compiler, referencePages } from "@graindoc/server/build";
import { createReferenceCatalog } from "@graindoc/server/catalog";
import { PackageDatabase, connectDatabase } from "@graindoc/server/sqlite";
import { Package, select } from "@graindoc/crawler/aql";

test("the build and runtime share the same bundled compiler", async () => {
  const bytes = readFileSync(new URL(import.meta.resolve("@graindoc/server/worker.wasm")));
  assert.ok(WebAssembly.validate(bytes));
  assert.equal((await import("../dist/compiler.js")).compiler, compiler);
  const pin = { name: "sdk", version: "1.0.0", entry: "." };
  assert.equal(referencePages([pin]).pages[0].prerender.outputPath, "/pinned/" + compiler + "/sdk/1.0.0.html");
});

test("the first query initializes empty SQLite storage and a failed import can retry", async (t) => {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  const storage = {
    sql: {
      exec(query, ...values) {
        if (query.startsWith("CREATE")) return sql.exec(query);
        return { toArray: () => sql.prepare(query).all(...values) };
      },
    },
  };
  const pin = { name: "sdk", version: "1.0.0", entry: "." };
  const site = createReferenceCatalog({ catalog: [], home: pin, pins: [pin] });
  let attempts = 0;
  async function load(pkg) {
    attempts++;
    assert.deepEqual(pkg, pin);
    throw Error("Missing pinned release");
  }
  const db = connectDatabase(site, (name) => {
    assert.equal(name, pin.name);
    return new PackageDatabase(storage, { compiler, load });
  });
  assert.equal(attempts, 0);
  await assert.rejects(db.all(select(Package)), /Missing pinned release/);
  await assert.rejects(db.all(select(Package)), /Missing pinned release/);
  assert.equal(attempts, 2);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM releases").get().n, 0);
});

test("registry SQLite runs the same conditional selections as a saved local model", async (t) => {
  const { sqlite } = await import("@graindoc/client/sqlite");
  const local = await sqlite(":memory:");
  const sql = new DatabaseSync(":memory:");
  t.after(() => {
    sql.close();
    local.close();
  });
  const plansUsed = [];
  let entryScans = 0;
  const storage = {
    transactionSync: (fn) => fn(),
    sql: {
      exec(text, ...values) {
        if (text.startsWith("CREATE")) return sql.exec(text);
        if (text.startsWith("SELECT DISTINCT entryPoint")) entryScans++;
        if (text.includes("grain_v1_packages AS")) {
          const plan = sql.prepare("EXPLAIN QUERY PLAN " + text).all(...values);
          plansUsed.push(plan.map(row => row.detail).join("\n"));
        }
        const rows = sql.prepare(text).all(...values);
        return {
          toArray: () => rows,
          one: () => {
            assert.equal(rows.length, 1);
            return rows[0];
          },
        };
      },
    },
  };
  const pin = { name: "sdk", version: "1.0.0", entry: "./feature" };
  const site = createReferenceCatalog({ catalog: [], home: pin, pins: [pin] });
  const url = "/npm/sdk/1.0.0?entry=.%2Ffeature";
  assert.deepEqual(site.target(url).selected.entryPoint, { path: pin.entry });
  const point = { path: pin.entry, conditions: ["node"] };
  assert.deepEqual(site.target(url + "&condition=node").selected.entryPoint, point);
  const id = { ecosystem: "npm", name: pin.name, version: pin.version };
  function item(name, parent, release = "public", hidden = false) {
    return {
      id: name,
      name,
      path: parent ? [parent, name] : [name],
      parent,
      release,
      hidden,
      visibility: "public",
      kind: parent ? "method" : "class",
      signature: { text: name },
      documentation: { summary: name, markdown: name },
    };
  }
  const symbols = [
    item("C"),
    item("show", "C"),
    item("preview", "C", "internal"),
    item("hidden", "C", "internal", true),
    item("other", undefined, "beta"),
  ];
  const exports = [
    { path: ["Alias"], entry_point: point, target: { target: "C" } },
    { path: ["Other"], entry_point: { path: pin.entry }, target: { target: "other" } },
  ];
  await local.save({ format_version: 1, packages: [{ id, language: "typescript", symbols, exports }] });
  let imports = 0;
  const server = new PackageDatabase(storage, {
    compiler,
    async load() {
      imports++;
      return { format_version: 1, packages: [{ id, language: "typescript", symbols, exports }] };
    },
  });
  let resolutions = 0;
  const hosted = connectDatabase(site, () => ({
    query(request) {
      if ("pin" in request) resolutions++;
      return server.query(request);
    },
  }));
  assert.throws(() => site.open(hosted, "/npm/unknown/1.0.0"), /Unknown release/);
  assert.equal(imports, 0);
  const route = site.open(hosted, url + "&symbol=Alias");
  const [article, index] = await Promise.all([route.getArticle(), route.getPackageIndex()]);
  assert.equal(article.declaration.id, "C");
  assert.deepEqual(article.members.map(row => row.id), ["show"]);
  assert.equal(index.pkg.name, "sdk");
  assert.equal(resolutions, 1);
  const spec = "sdk@1.0.0";
  const api = hosted.package(spec, point);
  const nav = hosted.package(spec, { allEntries: true });
  const minimumRelease = "internal";
  const fields = { symbolId: true, path: true, entryPoint: true, conditions: true, release: true };
  const plans = [
    hosted.package(spec).select({ id: true, entries: true, language: true }),
    nav.exports.where({ minimumRelease }).select(fields),
    api.exports.where({path:["Alias"]}).select({declarations:{id:true}}),
    api.exports.select({ ...fields, declarations: { id: true, children: { id: true } } }),
    nav.declarations.where({ minimumRelease }).select({ id: true, symbolId: true, release: true }),
    api.declarations.where({ ids: ["preview", "hidden", "other", "preview"], minimumRelease }).select(),
    api.declarations.where({ parent: "C", minimumRelease, limit: 1 }).select(),
    api.declarations.where({ name: "C", minimumRelease }).select({ children: { id: true } }),
    hosted
      .package(spec, { path: pin.entry, conditions: [] })
      .exports.where({ minimumRelease })
      .select(fields),
  ];
  for (const plan of plans) {
    const expected = await local.all(plan);
    assert.ok(expected.length);
    assert.deepEqual(await hosted.all(structuredClone(plan)), expected);
  }
  assert.equal(imports, 1);
  assert.equal(entryScans,1);
  assert.match(plansUsed.join("\n"), /aql_paths.*path=\?/);
  assert.match(plansUsed.join("\n"), /aql_routes/);
  assert.doesNotMatch(plansUsed.join("\n"), /MATERIALIZE grain_v1_declarations/);
  assert.deepEqual(await hosted.all(hosted.package("unknown@1.0.0").exports.select(fields)), []);
  assert.equal((await hosted.get(select(Package))).name, "sdk");
});

test("a route pins latest across projections, retries a failed resolution and refreshes on the next open", async () => {
  const home = { name: "sdk", version: "1.0.0", entry: "." };
  const site = createReferenceCatalog({ home, catalog: [home] });
  let resolutions = 0;
  const db = connectDatabase(site, () => ({
    async query(request) {
      if ("key" in request) return [{ id: request.key }];
      assert.equal(request.latest, true);
      if (++resolutions === 1) throw Error("offline");
      return { key: "release-" + resolutions };
    },
  }));
  const first = site.open(db, "/npm/sdk");
  await assert.rejects(first.getDeclaration("item"), /offline/);
  const [a, b] = await Promise.all([first.getDeclaration("a"), first.getDeclaration("b")]);
  assert.equal(a.id, "release-2");
  assert.equal(b.id, a.id);
  const next = site.open(db, "/npm/sdk");
  assert.equal((await next.getDeclaration("item")).id, "release-3");
  assert.equal((await first.getDeclaration("item")).id, a.id);
});
