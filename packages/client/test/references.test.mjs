import assert from "node:assert/strict";
import test from "node:test";
import { createGrainClient } from "../src/index.mjs";

const app = { ecosystem: "npm", name: "app", version: "1.0.0" };
const library = { ecosystem: "npm", name: "library", version: "2.0.0" };
const symbol = {
  id: "opaque-library-id", name: "Library", kind: "interface", path: ["Library"], visibility: "public", release: "public",
  signature: { text: "interface Library" }, documentation: { markdown: "Library.", summary: "Library." },
};

function hosted(extra = []) {
  const requests = [];
  const artifacts = new Map([["model.json", { format_version: 1, packages: [
    { id: app, language: "typescript", exports: [], symbols: [] },
    { id: library, language: "typescript", symbols: [symbol],
      exports: [{path:symbol.path,target:{target:symbol.id}}] },
    ...extra.map(({id}) => ({id,language:"typescript",exports:[],symbols:[]})),
  ] }]]);
  const client = createGrainClient("https://grain.test/api", {
    fetch(url) {
      const key = url.pathname.slice("/api/".length);
      requests.push(key);
      assert.ok(artifacts.has(key), `Unexpected artifact request ${key}`);
      return Promise.resolve(Response.json(artifacts.get(key)));
    },
  });
  return { client, requests };
}

test("following an opaque cross-package reference reuses the loaded model", async () => {
  const { client, requests } = hosted();
  await client.openPackage(app);
  assert.deepEqual(requests, ["model.json"]);
  const reference = { target: symbol.id };
  const resolved = client.resolve(app, reference);
  assert.equal(resolved, client.resolve(app, reference));
  assert.deepEqual(await resolved, symbol);
  assert.deepEqual(requests, ["model.json"]);
});

test("path references can select the only hosted version or specify an exact version", async () => {
  const reference = { package: { name: library.name }, path: symbol.path };
  const single = hosted();
  assert.deepEqual(await single.client.resolve(app, reference), symbol);
  assert.deepEqual(single.requests, ["model.json"]);

  const multiple = hosted([{ id: { ...library, version: "3.0.0" }, meta: "packages/dddddddddddddddd-19.json" }]);
  assert.equal(await multiple.client.resolve(app, reference), undefined);
  assert.deepEqual(multiple.requests, ["model.json"]);
  const exact = { ...reference, package: library };
  assert.deepEqual(await multiple.client.resolve(app, exact), symbol);
  assert.deepEqual(multiple.requests, ["model.json"]);
});

test("a model server error is surfaced without a fallback", async () => {
  const requests = [];
  const client = createGrainClient("https://grain.test/api", {
    async fetch(url) {
      requests.push(url.pathname);
      return new Response(null, { status: 503 });
    },
  });
  await assert.rejects(client.packages(), /model\.json returned HTTP 503/);
  assert.deepEqual(requests, ["/api/model.json"]);
});

test("cyclic aliases terminate without hiding an opaque ID on a sibling route", async () => {
  const path = ["Alias"];
  const model = { format_version: 1, packages: [
    { id: app, language: "typescript", symbols: [], exports: [
      { path, target: { path: ["Cycle"] } },
      { path: ["Cycle"], target: { path } },
      { path, target: { target: symbol.id } },
    ] },
    { id: library, language: "typescript", symbols: [symbol], exports: [] },
  ] };
  const client = createGrainClient("https://grain.test/api", {
    initialState: { version: 1, artifacts: { "model.json": model } },
  });
  assert.equal((await client.openDeclaration(app, path)).symbol.id, symbol.id);
  assert.equal(await client.symbol(app, symbol.id), undefined);
  assert.equal(await client.resolve(app, { target: symbol.id, package: app }), undefined);
  assert.deepEqual(await client.resolveSummaries(app, {}), []);
});
