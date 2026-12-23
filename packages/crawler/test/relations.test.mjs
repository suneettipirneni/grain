import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { indexPackage } from "@graindoc/crawler";
import {
  connect,
  Declaration,
  Export,
  Symbol as Binding,
  select,
  eq,
  on,
  Package,
} from "@graindoc/crawler/aql";
import { writeSQLite, openSQLite } from "@graindoc/crawler/aql/sqlite";

function fixture() {
  const rows = ["login", "login", "Merged", "Merged", "login", "local"].map((name, index) => ({
    id: String(index),
    name,
    path: [name],
    kind: name === "Merged" ? "interface" : "method",
    visibility: "public",
    release: "public",
    chunk: 0,
    ...(index < 2 && { overload: index + 1 }),
    ...(index === 2 && { relations: [{ kind: "merged-declaration", target: { target: "3" } }] }),
  }));
  const meta = {
    id: { name: "sdk", version: "1", ecosystem: "npm" },
    language: "typescript",
    symbols: rows,
    chunks: ["chunks/0123456789abcdef-1.json"],
    exports: ["login", "signIn"].flatMap((name) =>
      ["0", "1"].map((target) => ({ path: [name], target: { target } })),
    ),
  };
  return indexPackage(meta, () =>
    rows.map((row) => ({
      ...row,
      signature: { text: "method " + row.id },
      documentation: { summary: "test", markdown: "test" },
    })),
  );
}

test("each binding has independent declarations and exports across pack and SQLite sources", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "grain-relations-"));
  const path = join(dir, "test.db");
  const view = fixture();
  writeSQLite(view, path);
  const db = connect();
  const native = openSQLite(path);
  const js = openSQLite(path, { engine: "js" });
  t.after(() => {
    db.close();
    native.close();
    js.close();
    rmSync(dir, { force: true, recursive: true });
  });
  db.attach(view, "index");
  db.attach(native, "sqlite");
  db.attach(js, "js");
  for (const alias of ["index", "sqlite", "js"]) {
    const symbols = select(Binding).where(eq(Binding.id, "0"));
    const declarations = select({ id: Declaration.id, signature: Declaration.signature }).from(Declaration);
    const exports = select({ path: Export.path }).from(Export);
    assert.equal((await db.all(select(Binding), alias)).length, 4);
    assert.equal((await db.all(select(Declaration).where(eq(Declaration.symbolId, "2")), alias)).length, 2);
    const rows = await db.all(symbols.innerJoin(declarations, on(Binding.id, Declaration.symbolId)), alias);
    assert.deepEqual(
      rows.map((r) => r.right.signature.text),
      ["method 0", "method 1"],
    );
    const paths = await db.all(symbols.innerJoin(exports, on(Binding.id, Export.symbolId)), alias);
    assert.deepEqual(
      paths.map((r) => r.right.path),
      [["login"], ["signIn"]],
    );
    const match = select(Export).where(eq(Export.path, ["signIn"]), eq(Export.entryPoint, "."));
    const method = select(Declaration).where(eq(Declaration.overload, 2));
    const target = await db.get(match.innerJoin(method, on(Export.symbolId, Declaration.symbolId)), alias);
    assert.equal(target.right.id, "1");
    assert.equal(target.right.symbolId, "0");
    const local = select(Binding).where(eq(Binding.name, "local"));
    assert.equal(
      (await db.get(local.leftJoin(exports, on(Binding.id, Export.symbolId)), alias)).right,
      null,
    );
  }
  const scope = select(Package).where(eq(Package.alias, "index"));
  assert.equal((await db.all(select(Declaration).from(scope))).length, 6);
});

test("an exact export probes the index and respects a limited right side", async () => {
  const view = fixture();
  const db = connect();
  db.attach({
    ...view,
    walk() {
      assert.fail("unexpected full export scan");
    },
  });
  const route = select(Export).where(eq(Export.path, ["signIn"]), eq(Export.entryPoint, "."));
  const docs = select({ id: Declaration.id }).from(Declaration).where(eq(Declaration.overload, 2));
  const key = on(Export.symbolId, Declaration.symbolId);
  assert.equal((await db.get(route.innerJoin(docs, key))).right.id, "1");
  assert.equal((await db.get(route.leftJoin(docs.limit(0), key))).right, null);
  db.close();
});
