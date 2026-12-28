import assert from "node:assert/strict";
import test from "node:test";
import { createGrainClient } from "@graindoc/client";
import { createGrainServerClient } from "@graindoc/client/server";

const id = { ecosystem: "npm", name: "docs", version: "1.0.0" };
const declaration = name => ({
  id: name, name, path: [name], kind: "interface", visibility: "public", release: "public",
  signature: { text: `interface ${name}` }, documentation: { markdown: "", summary: "" },
});
const first = declaration("First");
const second = declaration("Second");
const exports = [first, second].map(symbol => ({ path: symbol.path, target: { target: symbol.id } }));
const meta = { id, language: "typescript", exports };
const basePath = "/api/grain";
const baseUrl = "https://docs.example.test" + basePath;

test("server instances share work within a render and isolate headers and caches between renders", async () => {
  const calls = [];
  const controller = new AbortController();
  function makeClient(name) {
    return createGrainServerClient(baseUrl, {
      headers: { "X-Workspace": name }, signal: controller.signal,
      async fetch(url, init) {
        assert.equal(url.href, baseUrl + "/model.json");
        assert.equal(init.signal, controller.signal);
        const workspace = init.headers.get("x-workspace");
        calls.push(workspace);
        return Response.json({ format_version: 1, packages: [{ ...meta, id: { ...id, name: workspace }, symbols: [first, second] }] });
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

test("a late response after refresh cannot replace the model being hydrated", async () => {
  const slow = Promise.withResolvers();
  const response = symbol => Response.json({ format_version: 1, packages: [{ ...meta, symbols: [symbol] }] });
  let calls = 0;
  const client = createGrainServerClient(() => (++calls === 1 ? slow.promise : response(second)));
  const old = client.openPackage(id);
  client.refresh();
  const current = client.openPackage(id);
  assert.equal((await current).summary(second.id).name, "Second");
  slow.resolve(response(first));
  assert.equal((await old).summary(first.id).name, "First");
  assert.equal(client.openPackage(id), current);
  assert.equal(client.dehydrate().artifacts["model.json"].packages[0].symbols[0].name, "Second");
  assert.equal(calls, 2);
});
