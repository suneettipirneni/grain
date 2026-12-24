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
  const assets = {
    fetch(url) {
      attempts++;
      assert.equal(url.pathname, "/pinned/" + compiler + "/sdk/1.0.0.pack");
      return new Response(null, { status: 404 });
    },
  };
  const db = connectDatabase(site, (name) => {
    assert.equal(name, pin.name);
    return new PackageDatabase(storage, { compiler, assets });
  });
  assert.equal(attempts, 0);
  await assert.rejects(db.all(select(Package)), /Missing pinned release/);
  await assert.rejects(db.all(select(Package)), /Missing pinned release/);
  assert.equal(attempts, 2);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM releases").get().n, 0);
});
