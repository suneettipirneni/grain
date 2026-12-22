import * as aql from "@graindoc/crawler/aql";
import test from "node:test";
import assert from "node:assert/strict";
import {
  connect,
  select,
  symbols as s,
  eq,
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
