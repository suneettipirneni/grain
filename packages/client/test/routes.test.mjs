import assert from "node:assert/strict";
import test from "node:test";
import { createGrainClient } from "@graindocs/client";
import { createGrainServerClient } from "@graindocs/client/server";

const id = { ecosystem: "test", name: "routes", version: "1" };
const fullPath = "packages/aaaaaaaaaaaaaaaa-1.json";
const routePath = "packages/bbbbbbbbbbbbbbbb-1.json";
const chunkPath = "chunks/cccccccccccccccc-1.json";
const symbols = ["First", "Second"].map(name => ({
  id: name, name, path: [name], kind: "class", visibility: "public", release: "public",
  signature: { text: name }, documentation: { markdown: "", summary: "" },
}));
const meta = {
  id, language: "test", chunks: [chunkPath],
  exports: symbols.map(symbol => ({ path: symbol.path, target: { target: symbol.id } })),
  symbols: symbols.map(({ signature, documentation, ...summary }) => ({ ...summary, chunk: 0 })),
};
const manifest = { fragment_version: 1, format_version: 1, packages: [{
  id, meta: fullPath, overview: routePath, routes: { '["first"]': routePath },
  prefetch: { chunks: [chunkPath], routes: { '["first"]': [0] } },
}] };

function fixture({ status, route = { ...meta, exports: meta.exports.slice(0, 1), symbols: meta.symbols.slice(0, 1) } } = {}) {
  const requests = [];
  const files = { "manifest.json": manifest, [fullPath]: meta, [routePath]: route, [chunkPath]: symbols };
  const client = createGrainServerClient(request => {
    const path = new URL(request.url).pathname.slice(1);
    requests.push(path);
    return path === routePath && status ? new Response(null, { status }) : Response.json(files[path]);
  });
  return { client, requests };
}

test("route views preserve isolated full navigation, concurrent reads and SSR hydration", async () => {
  const { client, requests } = fixture();
  const [first, repeated, overview] = await Promise.all([client.openRoute(id, ["First"]), client.openRoute(id, ["First"]), client.openOverview(id)]);
  assert.equal(overview.scoped, true);
  assert.equal(requests.filter(path => path === routePath).length, 1);
  assert.equal(first, repeated);
  assert.equal(first.scoped, true);
  assert.deepEqual(await first.package.symbol("First"), symbols[0]);
  assert.equal(first.package.summary("Second"), undefined);
  assert.ok(!requests.includes(fullPath));
  const restored = createGrainClient("https://test.invalid/", {
    initialState: JSON.parse(JSON.stringify(client.dehydrate())),
    fetch: () => assert.fail("A hydrated route should not fetch artifacts"),
  });
  const view = await restored.openRoute(id, ["FIRST"]);
  assert.equal(view.scoped, true);
  assert.deepEqual(await view.package.symbol("First"), symbols[0]);
  const full = await client.openPackage(id);
  assert.ok(full.summary("Second"));
  assert.deepEqual(await full.symbol("First"), symbols[0]);
  assert.equal(requests.filter(path => path === chunkPath).length, 1);
  assert.equal((await client.openRoute(id, ["Second"])).scoped, false);
  client.refresh();
  assert.equal((await client.openRoute(id, ["First"])).scoped, true);
  assert.equal(requests.filter(path => path === routePath).length, 2);
});

test("unadvertised or unavailable routes fall back, while broken artifacts surface errors", async () => {
  const absent = fixture();
  const fallback = await absent.client.openRoute(id, ["Second"]);
  assert.equal(fallback.scoped, false);
  assert.equal(fallback.package, await absent.client.openPackage(id));
  assert.equal((await absent.client.openRoute(id, ["Another"])).package, fallback.package);
  assert.ok(!absent.requests.includes(routePath));
  assert.equal(await absent.client.openRoute({ ...id, name: "missing" }, ["First"]), undefined);
  const missing = fixture({ status: 404 });
  assert.equal((await missing.client.openRoute(id, ["First"])).scoped, false);
  const failed = fixture({ status: 500 });
  await assert.rejects(failed.client.openRoute(id, ["First"]), /HTTP 500/);
  assert.ok(!failed.requests.includes(fullPath));
  const wrongPackage = fixture({ route: { ...meta, id: { ...id, name: "wrong" } } });
  await assert.rejects(wrongPackage.client.openRoute(id, ["First"]), /route metadata does not match/);
});
