import assert from "node:assert/strict";
import test from "node:test";
import { parseApiModel } from "@graindoc/model";
import { generate } from "@graindoc/wasm";

const identity = { name: "@example/catalog", version: "1.0.0" };

test("links relative imports, preserves Unicode and isolates edited files", async () => {
  const files = {
    "index.d.ts": "export * from './book.js';",
    "book.d.ts": "/** Café 📚\n * @public\n */ export interface Book { title: string }",
  };
  const { model, markdown } = await generate({ ...identity, files });
  const [pkg] = parseApiModel(model).packages;
  assert.equal(pkg.symbols.find(s => s.name === "Book").source.file, "book.d.ts");
  assert.match(Object.values(markdown).join(""), /Café 📚/);
  delete files["book.d.ts"];
  const [edited] = (await generate({ ...identity, files })).model.packages;
  assert(!edited.symbols.some(s => s.name === "Book"));
  assert(edited.diagnostics.some(d => d.code === "ts2307" && d.severity === "error"));
});

test("rejects bad file boundaries and recovers after errors", async () => {
  for (const entry of ["/x.d.ts", "../x.d.ts", "x/./y.d.ts", "x\\y.d.ts", "x.ts", "x//y.d.ts", "C:/x.d.ts"]) {
    await assert.rejects(generate({ ...identity, entry, files: { [entry]: "" } }), /relative declaration path/);
  }
  const files = { "index.d.ts": "export interface X {" };
  await assert.rejects(generate({ ...identity, name: "", files }), /name and version/);
  await assert.rejects(generate({ ...identity, files, tsconfig: {} }), /unknown field/);
  await assert.rejects(generate({ ...identity, files: {} }), /missing declaration entry/);
  const { model } = await generate({ ...identity, files });
  assert(model.packages[0].diagnostics.some(d => d.code === "ts1005"));
});

test("large single-threaded inputs cross the native parallel conversion threshold", async () => {
  const files = { "index.d.mts": Array.from({ length: 1050 }, (_, i) =>
    "/** @public */ export interface Book" + i + " { title: string }").join("\n") };
  const { model } = await generate({ ...identity, files, entry: "index.d.mts" });
  const [pkg] = parseApiModel(model).packages;
  assert.equal(pkg.symbols.filter(s => s.kind === "interface").length, 1050);
});
