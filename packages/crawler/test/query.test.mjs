import * as aql from "@graindoc/crawler/aql";
import test from "node:test";
import assert from "node:assert/strict";
import {
  connect,
  select,
  symbols as s,
  eq,
  on,
  ne,
  asc,
  desc,
  Kind,
  Visibility,
  membersOf,
} from "@graindoc/crawler/aql";

const methods = select({ label: s.name, signature: s.signature })
  .from(membersOf("Client"))
  .where(eq(s.kind, Kind.Method), eq(s.visibility, Visibility.Public));
const names = select({ name: s.name }).from(s);

function fixture() {
  const rows = ["z", "b", "a", "a"].map((name, id) => ({
    id,
    name,
    kind: id ? "method" : "property",
    visibility: "public",
    hidden: id === 2 ? true : undefined,
  }));
  const reads = [];
  const source = {
    meta: { symbols: rows },
    resolve: (name) => (name === "Client" ? { id: "root" } : undefined),
    membersOf: (id) => (id === "root" ? rows : []),
    declaration(id) {
      reads.push(id);
      return { ...rows[id], signature: { text: rows[id].name + "()" } };
    },
  };
  const { declaration, ...index } = source;
  return { reads, source, remote: { ...index, symbol: async (id) => declaration(id) } };
}

test("one plan runs against local and remote storage, projecting surviving rows only", async () => {
  const { source, remote, reads } = fixture();
  const db = connect();
  db.attach(source);
  db.attach(remote, "previous");
  const first = methods.orderBy(asc(s.name)).limit(1);
  assert.equal("run" in first, false);
  assert.deepEqual(await db.all(names.where(ne(s.kind, Kind.Property)).orderBy(desc(s.name))), [
    { name: "b" },
    { name: "a" },
    { name: "a" },
  ]);
  assert.deepEqual(await db.all(select({ sig: s.signature }).from(membersOf("missing"))), []);
  assert.deepEqual(await db.all(methods.limit(0)), []);
  assert.equal(await db.get(methods.limit(0)), undefined);
  assert.deepEqual(reads, []);
  const expected = { label: "a", signature: { text: "a()" } };
  assert.deepEqual(await db.all(first), [expected]);
  assert.deepEqual(await db.get(first, "previous"), expected);
  assert.deepEqual(reads, [2, 2]);
  assert.equal((await db.get(methods)).label, "b");
  assert.deepEqual(reads, [2, 2, 1]);
  assert.deepEqual(await db.all(names.where(eq(s.hidden, undefined)), "previous"), [
    { name: "z" },
    { name: "b" },
    { name: "a" },
  ]);
  assert.deepEqual(reads, [2, 2, 1]);
});

test("each connection owns its sources and lifecycle", async () => {
  const a = connect(),
    b = connect();
  const { source } = fixture();
  await assert.rejects(a.all(names), /Unknown/);
  a.attach(source);
  assert.throws(() => a.attach(source), /Already/);
  await assert.rejects(b.all(names), /Unknown/);
  b.attach(source);
  a.detach();
  await assert.rejects(a.get(names), /Unknown/);
  a.close();
  assert.throws(() => a.attach(source), /closed/);
  await assert.rejects(a.all(names), /closed/);
  assert.deepEqual(await b.get(names), { name: "z" });
  b.close();
});

test("rejects invalid columns, selections and limits", () => {
  assert.throws(() => names.limit(-1), RangeError);
  assert.throws(() => select({}), TypeError);
  assert.throws(() => select({ name: "name" }), TypeError);
  assert.throws(() => eq(s.signature, ""), TypeError);
  assert.throws(() => names.orderBy(asc(s.documentation)), TypeError);
});

test("each type selects only matching declarations and respects remote limits", async () => {
  const { remote, reads } = fixture();
  const db = connect();
  db.attach(remote);
  for (const [name, kind] of Object.entries(Kind)) {
    const result = await db.get(select(aql[name]));
    assert.equal(result?.kind, ["property", "method"].includes(kind) ? kind : undefined, name);
  }
  assert.deepEqual(reads.sort(), [0, 1]);
  db.close();
});

test("select accepts collections and preserves query filters, limits and projections", async () => {
  const { source, remote, reads } = fixture();
  const db = connect();
  db.attach(source);
  db.attach(remote, "remote");
  const sdk = select(aql.packages).where(eq(aql.Package.alias, "remote"));
  assert.deepEqual(await db.all(select(sdk)), await db.all(sdk));
  const names = select({ name: s.name });
  const methods = select(aql.Method).from(sdk).orderBy(asc(s.name)).limit(1);
  assert.deepEqual(await db.all(names.from(methods)), [{ name: "a" }]);
  assert.deepEqual(await db.all(names.from(aql.Property)), [{ name: "z" }, { name: "z" }]);
  assert.deepEqual(await db.all(select({ version: aql.Package.alias }).from(aql.Package)), [
    { version: "main" },
    { version: "remote" },
  ]);
  const projected = names.from(sdk.symbols).where(eq(s.name, "b"));
  assert.deepEqual(await db.all(select(projected)), [{ name: "b" }]);
  assert.deepEqual(reads, []);
  for (const [collection, alias] of [
    [s, "main"],
    [membersOf("Client"), "main"],
    [sdk.symbols, "remote"],
    [sdk.membersOf("Client"), "remote"],
  ]) {
    const row = await db.get(select(collection).where(eq(s.name, "b")));
    assert.equal(row.signature.text, "b()");
    assert.equal(row.package.alias, alias);
  }
  assert.deepEqual(reads, [1, 1, 1, 1]);
  assert.throws(() => names.from({}), TypeError);
  db.close();
});

test("SQL-style FROM selects complete or projected rows from the same collection", async () => {
  const { source, reads } = fixture();
  const db = connect();
  db.attach(source);
  const methods = select().from(aql.Method).orderBy(asc(s.name)).limit(2);
  assert.deepEqual(await db.all(select({ path: s.name }).from(methods)), [{ path: "a" }, { path: "a" }]);
  assert.deepEqual(await db.all(select({ name: aql.Package.alias }).from(aql.Package)), [{ name: "main" }]);
  assert.deepEqual(reads, []);
  assert.deepEqual(await db.all(methods), await db.all(select(aql.Method).orderBy(asc(s.name)).limit(2)));
  assert.deepEqual(await db.all(select().from(aql.Package)), await db.all(aql.packages));
  assert.deepEqual(await db.all(select().from(s)), await db.all(select(s)));
  assert.throws(() => select().from({ name: s.name }), TypeError);
  db.close();
});

test("JS execution preserves stable ties, null ordering and early limits", async () => {
  const db = connect();
  const rows = [
    { name: "a", overload: 2 },
    { name: "b" },
    { name: "c", overload: 2 },
    { name: "d", overload: 1 },
  ];
  db.attach({ meta: { symbols: rows } });
  const labels = async (query) => (await db.all(query)).map((row) => row.name);
  assert.deepEqual(await labels(names.orderBy(asc(s.overload))), ["b", "d", "a", "c"]);
  assert.deepEqual(await labels(names.orderBy(desc(s.overload)).limit(3)), ["a", "c", "d"]);
  assert.deepEqual(await labels(names.where(ne(s.overload, undefined))), ["a", "c", "d"]);
  assert.deepEqual(await labels(names), ["a", "b", "c", "d"]);
  rows.push({
    get name() {
      throw Error("read past limit");
    },
  });
  assert.deepEqual(await labels(names.where(eq(s.name, "a")).limit(1)), ["a"]);
  assert.deepEqual(await labels(names.limit(0)), []);
  db.close();
});

test("exact ID queries use the summary index and still enforce other predicates", async () => {
  const { source } = fixture();
  const rows = source.meta.symbols;
  source.summary = (id) => rows[id];
  Object.defineProperty(source.meta, "symbols", {
    get() {
      throw Error("full scan");
    },
  });
  const db = connect();
  db.attach(source);
  const byId = names.where(eq(s.id, 1));
  assert.deepEqual(await db.get(byId), { name: "b" });
  assert.equal(await db.get(names.where(eq(s.id, 1), eq(s.name, "z"))), undefined);
  assert.equal(await db.get(names.where(eq(s.id, 99))), undefined);
  db.close();
});

test("joins preserve duplicate matches and limit before loading declarations", async () => {
  const { source, reads } = fixture();
  const db = connect();
  db.attach(source);
  const a = select({ id: s.id, signature: s.signature }).from(s).where(eq(s.name, "a"));
  const pairs = a.innerJoin(a, on(s.name));
  assert.equal((await db.get(pairs)).right.id, 2);
  assert.deepEqual(reads, [2, 2]);
  assert.deepEqual(
    (await db.all(pairs)).map(({ left, right }) => [left.id, right.id]),
    [
      [2, 2],
      [2, 3],
      [3, 2],
      [3, 3],
    ],
  );
  assert.throws(() => a.innerJoin(a), /join keys/);
  assert.throws(() => a.leftJoin(a, on(s.id, s.hidden)), /Incompatible/);
  assert.throws(() => on(s.signature), /indexed/);
  assert.throws(() => pairs.limit(-1), /limit/);
  db.close();
});

test("declarationAt resolves CommonJS overloads without reading unselected bodies", async () => {
  const { remote, reads } = fixture();
  const db = connect();
  const rows = [1, 2].map((id) => ({ symbol: { id, overload: id, kind: "method" } }));
  db.attach({ ...remote, lookup: (path) => path.join(".") === "export=.login" ? rows : [] });
  const id = (options) => db.get(select({ id: s.id }).from(aql.declarationAt("login", options)));
  assert.deepEqual(await id(), { id: 1 });
  assert.deepEqual(await id({ overload: 2 }), { id: 2 });
  assert.equal(await id({ overload: 3 }), undefined);
  rows.push({ symbol: { id: 3, kind: "property" } });
  assert.equal(await id(), undefined);
  assert.deepEqual(await id({ kind: Kind.Property }), { id: 3 });
  assert.deepEqual(reads, []);
  db.close();
});
