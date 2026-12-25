import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { parseApiModel } from "@graindoc/model";

export const checks = {
  "wasm-type-view": async () => {
    const {generate,typeView}=await import("../../wasm/src/index.mjs");
    const {model}=await generate({name:"types",version:"1.0.0",files:{
      "index.d.ts":"export type Key = string | number; export type Row = Record<'id', Key>;"
    }});
    const row=model.packages[0].symbols.find(s=>s.name==="Row");
    const source=row.signature.text;
    assert.match((await typeView(model,row.id)).text,/string \| number/);
    assert.equal(row.signature.text,source);
  },
  "wasm-reference-extraction": async () => {
    const { extract, generate } = await import("../../wasm/src/index.mjs");
    const input = {
      name: "catalog", version: "1.0.0",
      files: {
        "index.d.ts": `
          export * from "./missing.js";
          export interface Book { title: string }
          export declare function find(id: number): Book;
          export declare function find(title: string): Book;
        `,
      },
    };
    const full = await generate(input);
    const reference = await extract(input);
    const [checked] = parseApiModel(full.model).packages;
    const [pkg] = parseApiModel(reference).packages;
    assert(checked.diagnostics.some(d => d.code === "ts2307"));
    assert.deepEqual(pkg.diagnostics, checked.diagnostics.filter(d => !/^ts[0-9]+$/.test(d.code)));
    assert.deepEqual(pkg.symbols, checked.symbols);
    assert.deepEqual(pkg.exports, checked.exports);
    assert.equal(Object.hasOwn(reference, "markdown"), false);
  },
  "wasm-declaration-generation": async env => {
    const { generate } = await import("../../wasm/src/index.mjs");
    const input = {
      name: "@example/catalog", version: "1.0.0", entry: "lib/index.d.ts",
      files: {
        "lib/index.d.ts": "export * from './books.js';",
        "lib/books.d.ts": `
          /** A library book. @public */
          export interface Book { title: string }
          /** Resolve a {@link Book}. @public */
          export declare function findBook(id: number): Book;
          /** Search by ISBN. @public */
          export declare function findBook(isbn: string): Book | undefined;
          /** @internal */
          export declare const _hidden: boolean;
        `,
      },
    };
    mkdirSync(env.path("virtual/lib"), { recursive: true });
    env.write("virtual/package.json", {name: input.name, version: input.version, types: input.entry});
    for (const [path, text] of Object.entries(input.files)) writeFileSync(env.path("virtual/" + path), text);
    const cli = env.run(["extract-typescript", "--manifest", env.path("virtual/package.json")]);
    const { model, markdown } = await generate(input);
    assert.deepEqual(parseApiModel(model), JSON.parse(cli.stdout));
    const reference = Object.values(markdown).join("\n");
    assert.match(reference, /findBook/);
    assert.doesNotMatch(reference, /_hidden/);
    await assert.rejects(generate({ ...input, files: {} }), /missing declaration entry/);
  },
};
