import assert from "node:assert/strict";
import test from "node:test";
import { bindCatalog, createGrainClient } from "@graindocs/client";

const id = { ecosystem: "npm", name: "@example/test", version: "1" };
const coordinate = "npm:@example/test@1";
const catalog = { packages: { [id.name]: coordinate, [coordinate]: coordinate } };

function model() {
  const symbols = [[], ["A", "b"], ["A.b"], ["A\\b"]].map((path, index) => ({
    id: "symbol" + index, path, name: path.at(-1) ?? id.name, kind: "module",
    visibility: "public", release: "public", signature: { text: "" },
    documentation: { markdown: "", summary: "" },
  }));
  const exports = symbols.map(symbol => ({ path: symbol.path, target: { target: symbol.id } }));
  return { format_version: 1, packages: [{ id, symbols, exports, language: "typescript" }] };
}

test("bound reads preserve root, member and literal segment identities and share requests", async () => {
  const client = createGrainClient("https://example.org", {
    initialState: { version: 1, artifacts: { "model.json": model() } },
    fetch: () => assert.fail("a bound client should reuse its seeded snapshot"),
  });
  const api = bindCatalog(client, catalog);
  for (const [path, segments, symbol] of [
    ["", [], "symbol0"],
    ["A.b", ["A", "b"], "symbol1"],
    ["A\\.b", ["A.b"], "symbol2"],
    ["A\\\\b", ["A\\b"], "symbol3"],
  ]) {
    const pending = api.openDeclaration(id.name, path);
    assert.equal(pending, client.openDeclaration(id, segments));
    assert.equal(pending, api.openDeclaration(coordinate, segments));
    assert.equal((await pending).symbol.id, symbol);
  }
  assert.equal(api.openPackage(id.name), client.openPackage(id));
  assert.equal(api.openRoute(id.name, "A.b"), client.openRoute(id, ["A", "b"]));
  assert.throws(() => api.openPackage("__proto__"), /Unknown or ambiguous/);
});

test("a catalog never silently redirects to another version after refresh", async () => {
  const latest = model();
  latest.packages[0].id = { ...id, version: "2" };
  const client = createGrainClient("https://example.org", {
    initialState: { version: 1, artifacts: { "model.json": model() } },
    fetch: url => url.pathname.endsWith("manifest.json")
      ? new Response(null, { status: 404 }) : Response.json(latest),
  });
  const api = bindCatalog(client, catalog);
  assert.equal((await api.lookupDeclaration(id.name, "A.b")).status, "found");
  api.client.refresh();
  assert.equal((await api.lookupDeclaration(id.name, "A.b")).status, "missing-package");
});
