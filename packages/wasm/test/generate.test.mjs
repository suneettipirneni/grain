import assert from "node:assert/strict";
import test from "node:test";
import { parseApiModel } from "@graindoc/model";
import { extract, generate } from "@graindoc/wasm";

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

test("model extraction validates the entry and leaves compiler diagnostics enabled for generation", async () => {
  const input = { ...identity, files: { "index.d.ts": "export interface X {" } };
  await assert.rejects(extract({ ...input, entry: "missing.d.ts" }), /missing declaration entry/);
  const reference = await extract(input);
  assert(!reference.packages[0].diagnostics?.some(d => d.code === "ts1005"));
  const checked = await generate(input);
  assert(checked.model.packages[0].diagnostics.some(d => d.code === "ts1005"));
});

test("model extraction preserves linked declaration identity, order and spelling across difficult inputs", async () => {
  for (const files of [
    {
      "index.d.ts": "export * from './good.js'; export * from './bad.js';",
      "good.d.ts": "/** A valid neighbor. */ export interface Good { value: number }",
      "bad.d.ts": "export interface Broken {",
    },
    {
      "index.d.ts": `
        export interface Row { id: number }
        export interface Row { title: string }
        /** Find a {@link Row}. */
        export declare function find(x: string): Row;
        export declare function find(x: string): Row;
        export declare function find(x: number): Row;
      `,
    },
    {
      "index.d.ts": "export { Missing as Other } from './absent.js'; export type Label = string;",
    },
    {
      "index.d.ts": "export * from './other.js'; export interface Row { id: number }",
      "other.d.ts": "export * from './index.js'; export type Item = import('./index.js').Row;",
    },
  ]) {
    const input = { ...identity, files };
    const { model } = await generate(input);
    const reference = await extract(input);
    assert(reference.packages[0].symbols.length > 0);
    for (const pkg of model.packages) {
      const remaining = pkg.diagnostics?.filter(d => !/^ts[0-9]+$/.test(d.code));
      if (remaining?.length) pkg.diagnostics = remaining;
      else delete pkg.diagnostics;
    }
    assert.deepEqual(reference, model);
  }
});
