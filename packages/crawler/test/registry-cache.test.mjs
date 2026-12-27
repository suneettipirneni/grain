import test from "node:test";
import assert from "node:assert/strict";
import { createPackageView } from "@graindoc/crawler";

test("an ID reader navigates aliases and overloads and retries failed reads", async () => {
  const symbols = [1, 2].map(overload => ({
    id: String(overload), name: "run", path: ["run"], kind: "function", overload,
    release: "public", visibility: "public",
  }));
  const exports = symbols.map(row => ({ path: ["run"], target: { target: row.id } }));
  exports.push({ path: ["X.run"], target: { target: "1" } }, { path: ["X","run"], target: { target: "2" } });
  let reads = 0;
  const view = createPackageView({
    id: { name: "sdk", ecosystem: "npm", version: "1" }, language: "typescript", symbols, exports,
  }, id => {
    if (!reads++) throw Error("offline");
    return symbols.find(item => item.id === id);
  });
  assert.equal(view.resolve("run"), undefined);
  assert.equal(view.resolve("run", { overload: 2 }).id, "2");
  assert.equal(view.resolve("X.run").id, "1");
  assert.equal(view.resolve(["X","run"]).id, "2");
  assert.equal(reads, 0);
  await assert.rejects(view.symbol("1"), /offline/);
  assert.equal(view.symbol("1"), view.symbol("1"));
  assert.equal(await view.symbol("1"), symbols[0]);
  assert.equal(reads, 2);
});
