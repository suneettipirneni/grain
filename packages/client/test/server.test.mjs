import assert from "node:assert/strict";
import test from "node:test";
import { createGrainClient } from "@graindocs/client";
import { createGrainServerClient } from "@graindocs/client/server";

const id = { ecosystem: "npm", name: "docs", version: "1.0.0" };
const metaPath = "packages/aaaaaaaaaaaaaaaa-19.json";
const firstChunk = "chunks/bbbbbbbbbbbbbbbb-20.json";
const secondChunk = "chunks/cccccccccccccccc-20.json";
const declaration = name => ({
  id: name, name, path: [name], kind: "interface", visibility: "public", release: "public",
  signature: { text: `interface ${name}` }, documentation: { markdown: "", summary: "" },
});
const first = declaration("First");
const second = declaration("Second");
const exports = [first, second].map(symbol => ({ path: symbol.path, target: { target: symbol.id } }));
const meta = { id, language: "typescript", exports };
const manifest = { fragment_version: 1, format_version: 1, packages: [{ id, meta: metaPath }] };
const files = {
  "manifest.json": manifest,
  [metaPath]: { ...meta, chunks: [firstChunk, secondChunk], symbols: [{ ...first, chunk: 0 }, { ...second, chunk: 1 }] },
  [firstChunk]: [first],
  [secondChunk]: [second],
};
const basePath = "/api/grain";
const baseUrl = "https://docs.example.test" + basePath;

test("the server client falls back when the advertised compact index returns 404", async () => {
  const index = "packages/dddddddddddddddd-23.json";
  const requests = [];
  const client = createGrainServerClient(request => {
    const path = new URL(request.url).pathname.slice(basePath.length + 1);
    requests.push(path);
    if (path === index) return new Response(null, { status: 404 });
    if (path === "manifest.json") {
      return Response.json({ ...manifest, packages: [{ ...manifest.packages[0], index }] });
    }
    return Response.json(files[path]);
  }, { basePath });
  assert.deepEqual(await client.symbol(id, first.id), first);
  assert.deepEqual(requests, ["manifest.json", index, metaPath, firstChunk]);
});

test("prefetch shares chunk reads with a declaration opened while metadata is pending", async () => {
  const index = Promise.withResolvers();
  const requests = [];
  const client = createGrainServerClient(async request => {
    const path = new URL(request.url).pathname.slice(basePath.length + 1);
    requests.push(path);
    if (path === "manifest.json") {
      return Response.json({ ...manifest, packages: [{ ...manifest.packages[0], prefetch: {
        chunks: [firstChunk], routes: { '["first"]': [0] },
      } }] });
    }
    if (path === metaPath) await index.promise;
    return Response.json(files[path]);
  }, { basePath });
  const symbol = client.symbol(id, first.id);
  await client.prefetch(id, ["First"]);
  assert.ok(requests.includes(firstChunk));
  index.resolve();
  assert.deepEqual(await symbol, first);
  assert.equal(requests.filter(path => path === firstChunk).length, 1);
});

test("server state seeds a new client and only unread fragments go over the wire", async () => {
  const requests = [];
  const server = createGrainServerClient(request => {
    const pathname = new URL(request.url).pathname;
    assert.ok(pathname.startsWith(basePath + "/"));
    const path = pathname.slice(basePath.length + 1);
    requests.push(path);
    assert.equal(request.headers.get("authorization"), "Bearer request-secret");
    assert.equal(request.headers.get("accept"), "application/json");
    return Response.json(files[path]);
  }, { basePath, headers: { Authorization: "Bearer request-secret" } });

  await server.openPackage(id);
  const navigationState = server.dehydrate();
  assert.deepEqual(Object.keys(navigationState.artifacts), ["manifest.json", metaPath]);
  assert.deepEqual(await server.symbol(id, first.id), first);
  assert.deepEqual(requests, ["manifest.json", metaPath, firstChunk]);
  assert.deepEqual(Object.keys(navigationState.artifacts), ["manifest.json", metaPath]);
  const state = JSON.stringify(server.dehydrate());
  assert.ok(!state.includes("request-secret"));
  const browserRequests = [];
  const browser = createGrainClient(baseUrl, {
    initialState: JSON.parse(state),
    async fetch(url) {
      const path = url.pathname.slice(basePath.length + 1);
      browserRequests.push(path);
      return Response.json(files[path]);
    },
  });
  assert.deepEqual(await browser.packages(), [id]);
  assert.equal((await browser.openPackage(id)).children().length, 2);
  assert.deepEqual(await browser.symbol(id, first.id), first);
  assert.deepEqual(browserRequests, []);
  assert.deepEqual(await browser.symbol(id, second.id), second);
  assert.deepEqual(browserRequests, [secondChunk]);

  browser.refresh();
  assert.deepEqual(await browser.packages(), [id]);
  assert.deepEqual(browserRequests, [secondChunk, "manifest.json"]);
  server.refresh();
  assert.deepEqual(server.dehydrate().artifacts, {});
});

test("server instances share work within a render and isolate headers and caches between renders", async () => {
  const calls = [];
  const controller = new AbortController();
  function makeClient(name) {
    return createGrainServerClient(baseUrl, {
      headers: { "X-Workspace": name }, signal: controller.signal,
      async fetch(url, init) {
        assert.equal(url.href, baseUrl + "/manifest.json");
        assert.equal(init.signal, controller.signal);
        const workspace = init.headers.get("x-workspace");
        calls.push(workspace);
        return Response.json({ ...manifest, packages: [{ id: { ...id, name: workspace }, meta: metaPath }] });
      },
    });
  }
  const one = makeClient("one");
  const two = makeClient("two");
  assert.equal(one.packages(), one.packages());
  const [[oneId], [twoId]] = await Promise.all([one.packages(), two.packages()]);
  assert.equal(oneId.name, "one");
  assert.equal(twoId.name, "two");
  assert.deepEqual(calls, ["one", "two"]);

  controller.abort();
  two.refresh();
  await assert.rejects(two.packages(), { name: "AbortError" });
  assert.deepEqual(two.dehydrate().artifacts, {});
  assert.deepEqual(calls, ["one", "two"]);
});

test("a single-file render can be restored without probing for a manifest", async () => {
  const model = { format_version: 1, packages: [{ ...meta, symbols: [first, second] }] };
  const server = createGrainServerClient(request => new URL(request.url).pathname === "/model.json"
    ? Response.json(model)
    : new Response(null, { status: 404 }));
  assert.deepEqual(await server.symbol(id, first.id), first);
  const state = server.dehydrate();
  assert.deepEqual(Object.keys(state.artifacts), ["model.json"]);
  const client = createGrainClient(baseUrl, {
    initialState: state,
    fetch: () => assert.fail("Seeded single-file model should need no HTTP requests"),
  });
  assert.deepEqual(await client.symbol(id, second.id), second);
});
