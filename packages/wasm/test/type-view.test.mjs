import assert from "node:assert/strict";
import test from "node:test";
import { generate, typeView } from "@graindoc/wasm";

test("WASI follows linked aliases, preserves authored text and validates the requested view", async () => {
  const { model } = await generate({
    name: "library",
    version: "1.0.0",
    files: {
      "index.d.ts": "export type Id = string | number; export type Labels = Record<'clé', Id>;",
    },
  });
  const row = model.packages[0].symbols.find((item) => item.name === "Labels");
  const before = JSON.stringify(model);
  const expanded = await typeView(model, row.id);
  assert.match(expanded.text, /clé/);
  assert.match(expanded.text, /string \| number/);
  assert.equal(JSON.stringify(model), before);
  await assert.rejects(typeView(model, row.id, { depth: 0 }), /depth/);
  await assert.rejects(typeView(model, "missing"), /TypeScript symbol/);
  const simplified = await typeView(model, row.id, { mode: "simplify" });
  assert.equal(typeof simplified.text, "string");
});
