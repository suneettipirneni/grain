import test from "node:test";
import assert from "node:assert/strict";
import { symbols } from "@graindoc/crawler";

test("plans are reusable and project only the surviving rows", async () => {
  const rows = ["z", "b", "a"].map((name, id) => ({ id, name, kind: id ? "method" : "property" }));
  const reads = [];
  const view = {
    meta: { symbols: rows },
    resolve: (name) => (name === "Client" ? { id: "root" } : undefined),
    membersOf: (id) => (id === "root" ? rows : []),
    declaration(id) {
      reads.push(id);
      return { ...rows[id], signature: { text: rows[id].name + "()" } };
    },
  };
  const methods = symbols.membersOf("Client").where("kind", "method");
  const first = methods.orderBy("name").limit(1).select("name", "signature");
  assert.deepEqual(methods.select("name").run(view), [{ name: "b" }, { name: "a" }]);
  assert.deepEqual(symbols.membersOf("missing").select("name").run(view), []);
  assert.deepEqual(symbols.limit(0).select("signature").run(view), []);
  assert.deepEqual(reads, []);
  const expected = [{ name: "a", signature: { text: "a()" } }];
  assert.deepEqual(first.run(view), expected);
  assert.deepEqual(reads, [2]);
  const { declaration, ...index } = view;
  const remote = { ...index, symbol: async (id) => declaration(id) };
  assert.deepEqual(await first.run(remote), expected);
  assert.deepEqual(await symbols.orderBy("name", "desc").limit(1).select("name").run(remote), [
    { name: "z" },
  ]);
  assert.deepEqual(reads, [2, 2]);
  assert.throws(() => symbols.limit(-1), RangeError);
  assert.throws(() => symbols.select(), TypeError);
});
