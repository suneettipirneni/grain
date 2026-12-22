import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { indexPackage } from "@graindoc/crawler";
import {
  Class,
  Module,
  Namespace,
  Package,
  Method,
  connect,
  packages as p,
  symbols as s,
  eq,
  asc,
  desc,
  select,
} from "@graindoc/crawler/aql";
import { writeSQLite, openSQLite } from "@graindoc/crawler/aql/sqlite";

function fixture(name, version, rootKind = "class") {
  const rows = ["Client", "login", "logout"].map((label, i) => ({
    id: label,
    name: label,
    kind: i ? "method" : rootKind,
    path: i ? ["Client", label] : [label],
    parent: i ? "Client" : undefined,
    visibility: "public",
    release: "public",
    chunk: 0,
  }));
  const meta = {
    id: { ecosystem: "npm", name, version },
    language: "typescript",
    symbols: rows,
    chunks: ["chunks/0123456789abcdef-1.json"],
    exports: [
      {
        path: ["Client"],
        target: { target: "Client" },
        entry_point: { path: "./v10", conditions: ["types", "import"] },
      },
      { path: ["Alias"], target: { target: "Client" }, release: "beta" },
    ],
  };
  return indexPackage(meta, () =>
    rows.map((row) => ({
      ...row,
      signature: { text: version + " " + row.name },
      documentation: { markdown: "", summary: "" },
    })),
  );
}

function file(t) {
  const dir = mkdtempSync(join(tmpdir(), "grain-aql-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "test.db");
}

test("select packages before reading symbols across SQLite and pack sources", async (t) => {
  const path = file(t);
  writeSQLite(fixture("sdk", "1"), path);
  const sqlite = openSQLite(path);
  const db = connect();
  t.after(() => {
    db.close();
    sqlite.close();
  });
  db.attach(sqlite, "old");
  db.attach(fixture("sdk", "2"), "new");
  db.attach(fixture("other", "3"), "other");

  const sdk = p.where(eq(p.name, "sdk"));
  const versions = await db.all(sdk.orderBy(desc(p.version)));
  assert.deepEqual(
    versions.map((row) => row.alias),
    ["new", "old"],
  );
  assert.deepEqual(await db.all(select({ name: p.name }).from(p).limit(1)), [{ name: "sdk" }]);
  const owner = sdk.membersOf("Client", { entryPoint: { path: "./v10", conditions: ["import", "types"] } });
  const methods = select({ pkg: p.name, version: p.version, name: s.name, signature: s.signature })
    .from(owner)
    .orderBy(asc(s.name));
  assert.deepEqual(
    await db.all(methods.limit(2)),
    ["1", "2"].map((version) => ({
      pkg: "sdk",
      version,
      name: "login",
      signature: { text: version + " login" },
    })),
  );
  assert.equal((await db.get(methods, "old")).version, "1");
  assert.deepEqual(await db.all(select({ name: s.name }).from(sdk.membersOf("Client"))), []);
  assert.deepEqual(await db.all(select({ name: s.name }).from(sdk.membersOf("Alias"))), []);
  assert.equal(
    (await db.all(select({ name: s.name }).from(sdk.membersOf("Alias", { minimumRelease: "beta" }))))
      .length,
    4,
  );
  const newest = sdk.orderBy(desc(p.version)).limit(1);
  assert.deepEqual(
    await db.all(
      select({ name: s.name, version: p.version }).from(newest.symbols).where(eq(s.name, "login")),
    ),
    [{ name: "login", version: "2" }],
  );
  assert.deepEqual(
    await db.all(select({ name: s.name }).from(sdk.symbols).where(eq(s.name, "x' OR 1=1 --"))),
    [],
  );
  assert.deepEqual(
    await db.all(select({ name: s.name }).from(sdk.symbols).where(eq(s.parent, undefined))),
    [{ name: "Client" }, { name: "Client" }],
  );
  assert.throws(() => p.where(eq(s.name, "sdk")), TypeError);
  assert.throws(() => select({ name: s.name }).from(p), TypeError);
});

test("failed imports leave no partial database and existing files are preserved", (t) => {
  const path = file(t);
  const view = fixture("sdk", "1");
  assert.throws(
    () =>
      writeSQLite(
        {
          ...view,
          declaration() {
            throw Error("unavailable");
          },
        },
        path,
      ),
    /unavailable/,
  );
  assert.equal(existsSync(path), false);
  writeSQLite(view, path);
  assert.throws(() => writeSQLite(view, path), { code: "EEXIST" });
  openSQLite(path).close();
});

test("type selectors retain package identity across SQLite and local indexes", async (t) => {
  const path = file(t);
  writeSQLite(fixture("sdk", "1", "module"), path);
  const sqlite = openSQLite(path);
  const db = connect();
  t.after(() => {
    db.close();
    sqlite.close();
  });
  db.attach(sqlite, "old");
  db.attach(fixture("sdk", "2", "module"), "new");
  db.attach(fixture("other", "3", "namespace"), "other");

  const sdk = select(Package).where(eq(Package.name, "sdk"));
  assert.deepEqual(
    (await db.all(sdk)).map((row) => row.version),
    ["1", "2"],
  );
  const modules = select(Module).orderBy(asc(Module.name));
  const rows = await db.all(modules);
  assert.deepEqual(
    rows.map((row) => [row.kind, row.package.alias, row.signature.text]),
    [
      ["module", "old", "1 Client"],
      ["module", "new", "2 Client"],
    ],
  );
  assert.equal((await db.get(modules.from(sdk.where(eq(Package.version, "2"))))).package.alias, "new");
  assert.equal((await db.get(select(Namespace))).package.name, "other");
  assert.deepEqual(await db.all(select(Class)), []);
  assert.deepEqual(
    (
      await db.all(
        select(Method)
          .from(sdk.membersOf("Alias", { minimumRelease: "beta" }))
          .where(eq(Method.name, "login")),
      )
    ).map((row) => row.signature.text),
    ["1 login", "2 login"],
  );
  assert.deepEqual(await db.all(select(Module).from(sdk.symbols)), rows);
  assert.throws(() => select(Method).from(modules), TypeError);
});
