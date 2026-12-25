import assert from "node:assert/strict";
import test from "node:test";
import { extract, typeView } from "@graindoc/wasm";
import { storedTypeView } from "@graindoc/wasm/stored";

test("a stored view keeps linked member types and stops at cycles", async () => {
  const model = await extract({
    name: "saved",
    version: "1.0.0",
    files: { "index.d.ts": "export type Id = string | number; export interface User { id: Id; next: User }" },
  });
  const [pkg] = model.packages;
  const owner = pkg.symbols.find((row) => row.name === "User");
  const reader = {
    async getPackage() {
      return pkg;
    },
    async getDeclarations(ids, { select }) {
      assert.equal(select, true);
      return ids.map((id) => pkg.symbols.find((row) => row.id === id) ?? null);
    },
    async getChildren(parents, { limit }) {
      return pkg.symbols.filter((row) => parents.includes(row.parent)).slice(0, limit);
    },
  };
  for (const mode of ["expand", "simplify"]) {
    const options = { mode, depth: 2 };
    assert.deepEqual(
      await storedTypeView(reader, owner.id, options),
      await typeView(model, owner.id, options),
    );
  }
  await assert.rejects(storedTypeView(reader, "missing"), /TypeScript symbol/);
  await assert.rejects(storedTypeView(reader, owner.id, { signal: AbortSignal.abort() }), {
    name: "AbortError",
  });
});

test("stop before decoding an unbounded set of children or following external links", async () => {
  const reader = {
    async getPackage() {
      return { language: "typescript" };
    },
    async getDeclarations(ids) {
      assert.deepEqual(ids, ["owner"]);
      const references = [{ package: "other", target: "outside" }, { target: "owner" }];
      return [{ id: "owner", kind: "interface", signature: { references } }];
    },
    async getChildren(parents, { limit, select }) {
      assert.deepEqual(parents, ["owner"]);
      assert.equal(select, true);
      assert.equal(limit, 2048);
      return Array(limit).fill({});
    },
  };
  await assert.rejects(storedTypeView(reader, "owner"), /exceeds 2,048/);
  await assert.rejects(storedTypeView({ getPackage: async () => undefined }, "owner"), /saved TypeScript/);
});
