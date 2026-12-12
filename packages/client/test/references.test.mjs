import assert from "node:assert/strict";
import test from "node:test";
import { createGrainClient } from "../src/index.mjs";

const app = { ecosystem: "npm", name: "app", version: "1.0.0" };
const library = { ecosystem: "npm", name: "library", version: "2.0.0" };
const appMeta = "packages/aaaaaaaaaaaaaaaa-19.json";
const libraryMeta = "packages/bbbbbbbbbbbbbbbb-19.json";
const libraryChunk = "chunks/cccccccccccccccc-20.json";
const symbol = {
  id: "opaque-library-id", name: "Library", kind: "interface", path: ["Library"], visibility: "public", release: "public",
  signature: { text: "interface Library" }, documentation: { markdown: "Library.", summary: "Library." },
};

function hosted(extra = []) {
  const requests = [];
  const artifacts = new Map(Object.entries({
    "manifest.json": { fragment_version: 1, format_version: 1, packages: [
      { id: app, meta: appMeta }, { id: library, meta: libraryMeta }, ...extra,
    ] },
    [appMeta]: { id: app, language: "typescript", chunks: [], exports: [], symbols: [] },
    [libraryMeta]: {
      id: library, language: "typescript", chunks: [libraryChunk],
      exports: [{ path: symbol.path, target: { target: symbol.id } }],
      symbols: [{ ...symbol, chunk: 0 }],
    },
    [libraryChunk]: [symbol],
  }));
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

test("following an opaque cross-package reference fetches only its declaration chunk", async () => {
  const { client, requests } = hosted();
  await client.openPackage(app);
  assert.deepEqual(requests, ["manifest.json", appMeta]);
  const reference = { target: symbol.id };
  const resolved = client.resolve(app, reference);
  assert.equal(resolved, client.resolve(app, reference));
  assert.deepEqual(await resolved, symbol);
  assert.deepEqual(requests, ["manifest.json", appMeta, libraryMeta, libraryChunk]);
});

test("path references can select the only hosted version or specify an exact version", async () => {
  const reference = { package: { name: library.name }, path: symbol.path };
  const single = hosted();
  assert.deepEqual(await single.client.resolve(app, reference), symbol);
  assert.deepEqual(single.requests, ["manifest.json", libraryMeta, libraryChunk]);

  const multiple = hosted([{ id: { ...library, version: "3.0.0" }, meta: "packages/dddddddddddddddd-19.json" }]);
  assert.equal(await multiple.client.resolve(app, reference), undefined);
  assert.deepEqual(multiple.requests, ["manifest.json"]);
  const exact = { ...reference, package: library };
  assert.deepEqual(await multiple.client.resolve(app, exact), symbol);
  assert.deepEqual(multiple.requests, ["manifest.json", libraryMeta, libraryChunk]);
});

test("a manifest server error is surfaced without requesting the single-file model", async () => {
  const requests = [];
  const client = createGrainClient("https://grain.test/api", {
    async fetch(url) {
      requests.push(url.pathname);
      return new Response(null, { status: 503 });
    },
  });
  await assert.rejects(client.packages(), /manifest\.json returned HTTP 503/);
  assert.deepEqual(requests, ["/api/manifest.json"]);
});
