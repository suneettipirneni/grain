import { DatabaseSync } from "node:sqlite";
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
  on,
  ne,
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

test("native SQL matches JS filters, ordering, limits and projections", async (t) => {
  const path = file(t);
  const fixtureView = fixture("sdk", "1");
  const labels = ["\uE000", "\u{10000}", "\u{10000}"];
  const rows = fixtureView.meta.symbols.map((row, i) => ({
    ...row,
    name: labels[i],
    hidden: i === 1,
    overload: i || undefined,
  }));
  const view = indexPackage({ ...fixtureView.meta, symbols: rows }, () =>
    rows.map(({ hidden, ...row }) => ({
      ...fixtureView.declaration(row.id),
      ...row,
      ...(hidden ? { hidden } : {}),
    })),
  );
  writeSQLite(view, path);
  const sql = openSQLite(path);
  const js = openSQLite(path, { engine: "js" });
  const db = connect();
  db.attach(view);
  db.attach(sql, "native");
  db.attach(js, "js");
  t.after(() => {
    db.close();
    sql.close();
    js.close();
  });
  const all = select({ ...s }).from(s);
  const names = select({ id: s.id, parent: s.parent, hidden: s.hidden, path: s.path }).from(s);
  const sig = select({ label: s.name, sig: s.signature }).from(s);
  const cases = [
    all,
    names.where(eq(s.hidden, false)),
    names.where(ne(s.parent, "Client")),
    names.where(eq(s.overload, undefined)),
    names.where(ne(s.hidden, true), ne(s.overload, 1)),
    names.orderBy(asc(s.overload)),
    names.orderBy(desc(s.hidden)),
    names.orderBy(asc(s.name)).limit(2),
    names.orderBy(desc(s.name)),
    names.limit(0),
    sig.orderBy(asc(s.name)),
    select({ doc: s.documentation, hidden: s.hidden }).from(s),
    select({ optional: s.events }).from(s),
    select({ "title; DROP TABLE symbols; --": s.id }).from(s).where(ne(s.id, "' OR 1=1 --")),
    select({ pkg: p.name }).from(s),
  ];
  for (const q of cases) {
    const expected = await db.all(q);
    for (const alias of ["native", "js"]) {
      assert.deepEqual(await db.get(q, alias), expected[0]);
      assert.deepEqual(await db.all(q, alias), expected);
    }
  }
  assert.throws(() => openSQLite(path, { engine: "other" }), TypeError);
});

test("native selection can read snapshots without the new index or sort metadata", async (t) => {
  const path = file(t);
  writeSQLite(fixture("old", "1"), path);
  const old = new DatabaseSync(path);
  old.exec("ALTER TABLE package DROP COLUMN utf16; DROP INDEX by_kind_name;");
  old.close();
  const db = connect();
  const snapshot = openSQLite(path);
  db.attach(snapshot);
  t.after(() => {
    db.close();
    snapshot.close();
  });
  const byName = select({ id: s.id }).from(s).where(eq(s.kind, "method")).orderBy(desc(s.name)).limit(1);
  assert.deepEqual(await db.all(byName), [{ id: "logout" }]);
  const bad = select({ id: s.id })
    .from(s)
    .where(eq({ key: "unknown", indexed: true }, 1));
  await assert.rejects(db.all(bad), /Invalid SQLite symbol column/);
});

test("join projected rows across SQLite and packs by path and overload", async (t) => {
  const path = file(t);
  writeSQLite(fixture("sdk", "1"), path);
  for (const engine of ["sqlite", "js"]) {
    const sqlite = openSQLite(path, { engine });
    const db = connect();
    t.after(() => {
      db.close();
      sqlite.close();
    });
    db.attach(sqlite, "old");
    db.attach(fixture("sdk", "2"), "new");
    const methods = (version) =>
      select({ method: s.name, sig: s.signature })
        .from(select(Method).from(p.where(eq(p.version, version))))
        .orderBy(asc(s.name));
    const current = methods("2");
    const previous = methods("1").limit(1);
    const keys = [on(s.path), on(s.overload)];
    const inner = current.innerJoin(previous, ...keys);
    const first = {
      left: { method: "login", sig: { text: "2 login" } },
      right: { method: "login", sig: { text: "1 login" } },
    };
    assert.deepEqual(await db.all(inner), [first]);
    const outer = current.leftJoin(previous, ...keys);
    assert.deepEqual(await db.get(outer), first);
    assert.deepEqual(await db.all(outer.limit(0)), []);
    assert.deepEqual(await db.all(outer), [
      first,
      { left: { method: "logout", sig: { text: "2 logout" } }, right: null },
    ]);
    const owners = methods("1").innerJoin(select(Class), on(s.parent, s.id), on(p.alias));
    assert.deepEqual(
      (await db.all(owners)).map(({ right }) => right.package.version),
      ["1", "1"],
    );
    assert.deepEqual(
      (await db.all(select(Package).innerJoin(current, on(p.version)))).map(({ left }) => left.alias),
      ["new", "new"],
    );
  }
});

test("native SQLite joins keep input scopes, ordering and limits without scanning in JS", async (t) => {
  const path = file(t);
  writeSQLite(fixture("sdk", "1"), path);
  const sqlite = openSQLite(path);
  const db = connect();
  t.after(() => {
    db.close();
    sqlite.close();
  });
  db.attach({
    ...sqlite,
    query() {
      assert.fail("expected a single native join");
    },
  });
  const methods = select({ method: s.name, path: s.path }).from(Method).orderBy(desc(s.name));
  const owners = methods.innerJoin(select(Class), on(s.parent, s.id));
  const result = await db.get(owners);
  assert.equal(result.right.name, "Client");
  assert.deepEqual(result.left, { method: "logout", path: ["Client", "logout"] });
  const previous = select({ signature: s.signature }).from(Method).where(eq(s.name, "login"));
  const compare = methods.leftJoin(previous, on(s.path), on(s.overload));
  assert.deepEqual(await db.all(compare), [
    { left: result.left, right: null },
    { left: { method: "login", path: ["Client", "login"] }, right: { signature: { text: "1 login" } } },
  ]);
  assert.deepEqual(await db.all(compare.limit(1)), [await db.get(compare)]);
  assert.deepEqual(await db.all(methods.innerJoin(previous.limit(0), on(s.id))), []);
  const missing = select(p.membersOf("Missing"));
  assert.equal((await db.get(methods.leftJoin(missing, on(s.name)))).right, null);
});

test("declarationAt projects aliases and conditioned exports across JS and SQLite", async (t) => {
  const path = file(t);
  const view = fixture("sdk", "1");
  writeSQLite(view, path);
  const db = connect();
  const native = openSQLite(path);
  const js = openSQLite(path, { engine: "js" });
  t.after(() => { db.close(); native.close(); js.close(); });
  db.attach(view, "index");
  db.attach(native, "native");
  db.attach(js, "js");
  const point = { entryPoint: { path: "./v10", conditions: ["import", "types"] } };
  const client = select({ id: s.id, signature: s.signature }).from(p.declarationAt("Client", point));
  const login = select(Method).from(p.membersOf("Client", point)).where(eq(s.name, "login"));
  for (const alias of ["index", "native", "js"]) {
    assert.deepEqual(await db.get(client, alias), { id: "Client", signature: { text: "1 Client" } });
    assert.equal((await db.get(client.innerJoin(login, on(s.id, s.parent)), alias)).right.name, "login");
    assert.equal(await db.get(select(s).from(p.declarationAt("Client")), alias), undefined);
    assert.equal(await db.get(select(s).from(p.declarationAt("Alias")), alias), undefined);
    const beta = p.declarationAt("Alias", { minimumRelease: "beta", id: "stale" });
    assert.equal((await db.get(select(Class).from(beta), alias)).id, "Client");
  }
});
