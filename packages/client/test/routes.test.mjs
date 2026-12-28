import assert from "node:assert/strict";
import test from "node:test";
import { createGrainClient } from "@graindoc/client";
import { createGrainServerClient } from "@graindoc/client/server";

const id = { ecosystem: "test", name: "routes", version: "1" };
const symbols = ["First", "Second"].map(name => ({
  id: name, name, path: [name], kind: "class", visibility: "public", release: "public",
  signature: { text: name }, documentation: { markdown: "", summary: "" },
}));
function fixture() {
  const pkg = { id, language: "test", symbols, exports: symbols.map(row => ({path:row.path,target:{target:row.id}})) };
  const requests = [];
  const client = createGrainServerClient(request => {
    requests.push(new URL(request.url).pathname);
    return Response.json({ format_version: 1, packages: [pkg] });
  });
  return { client, requests };
}

test("openDeclaration reuses the declaration promise through hydration and resets on refresh", async () => {
  const { client, requests } = fixture();
  const path = ["First"];
  const pending = client.openDeclaration(id, path);
  const detail = client.lookupDeclaration(id, path);
  path[0] = "Second";
  assert.equal(detail, client.lookupDeclaration(id, ["First"]));
  assert.deepEqual(await detail, { status: "found", declaration: await pending });
  assert.equal(pending, client.openDeclaration("test:routes@1", ["First"], {}));
  const read = await pending;
  assert.deepEqual(read.symbol, symbols[0]);
  assert.equal(read.package, await client.openPackage(id));
  assert.deepEqual(requests, ["/model.json"]);
  const restored = createGrainClient("https://test.invalid/", {
    initialState: JSON.parse(JSON.stringify(client.dehydrate())),
    fetch: () => assert.fail("hydrated declaration fetched an artifact"),
  });
  assert.deepEqual((await restored.openDeclaration(id, ["First"])).symbol, symbols[0]);
  const revisions = [];
  const stop = client.subscribe(() => revisions.push(client.getRevision()));
  client.refresh();
  const renewed = client.openDeclaration(id, ["First"]);
  assert.notEqual(renewed, pending);
  await renewed;
  stop();
  client.refresh();
  assert.deepEqual(revisions, [1]);
});

test("declarations respect ambiguity, entry points, release policy, aliases and ownership", async () => {
  const other = { ...id, name: "other" };
  const functions = [1, 2].map(overload => ({
    ...symbols[0], id: "fn" + overload, kind: "function", overload,
  }));
  const alias = { path: ["Alias"], target: { target: "Second" } };
  const model = { format_version: 1, packages: [
    { id, language: "test", symbols: functions, exports: [
      ...functions.map(fn => ({ path: fn.path, target: { target: fn.id } })),
      { path: ["Private"], target: { target: "fn1" }, release: "internal" },
      { path: ["Feature"], entry_point: { path: "./feature" }, target: { target: "fn1" } },
      alias, alias,
    ] },
    { id: other, language: "test", symbols: [symbols[1]], exports: [] },
  ] };
  const client = createGrainClient("https://test.invalid/", {
    initialState: { version: 1, artifacts: { "model.json": model } },
  });
  const result = await client.lookupDeclaration(id, ["First"]);
  assert.equal(result.status, "ambiguous");
  assert.deepEqual(result.matches.map(m => m.symbol.overload), [1, 2]);
  assert.equal((await client.lookupDeclaration("test:unknown@1", ["First"])).status, "missing-package");
  assert.equal((await client.lookupDeclaration(id, ["Missing"])).status, "missing-export");
  assert.throws(() => client.lookupDeclaration(id, ["First"], { overload: NaN }), /integer overload/);
  assert.equal(await client.openDeclaration(id, ["First"]), undefined);
  assert.equal(await client.openDeclaration(id, ["Missing"]), undefined);
  assert.equal((await client.openDeclaration(id, ["First"], { overload: 2 })).symbol.id, "fn2");
  assert.equal(await client.openDeclaration(id, ["First"], { overload: 2, kind: "class" }), undefined);
  assert.equal(await client.openDeclaration(id, ["Private"]), undefined);
  assert.equal((await client.openDeclaration(id, ["Private"], { minimumRelease: "internal" })).symbol.id, "fn1");
  assert.equal(await client.openDeclaration(id, ["Feature"]), undefined);
  assert.equal((await client.openDeclaration(id, ["Feature"], { entryPoint: { path: "./feature" } })).symbol.id, "fn1");
  const resolved = await client.openDeclaration(id, ["Alias"]);
  assert.deepEqual(resolved.symbol, symbols[1]);
  assert.deepEqual(resolved.package.meta.id, other);
});

test("the root export is a valid lookup even though an empty reference has no target", async () => {
  const model = { format_version: 1, packages: [{
    id, language: "test", symbols, exports: [{ path: [], target: { target: "First" } }],
  }] };
  const client = createGrainClient("https://test.invalid/", {
    initialState: { version: 1, artifacts: { "model.json": model } },
  });
  assert.equal((await client.openDeclaration(id, [])).symbol.id, "First");
  assert.equal(await client.resolve(id, {}), undefined);
});
