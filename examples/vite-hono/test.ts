import test from "node:test";
import assert from "node:assert/strict";
import { reader } from "./server.ts";

const app = reader();
const endpoint = "/api/grain/catalog/";

test("catalog serves models and conditional reads", async () => {
  assert.ok(
    (await (await app.request("/api/releases")).json()).includes("catalog"),
  );
  const response = await app.request(endpoint + "model.json");
  assert.equal(response.status, 200);
  const { packages } = await response.json();
  assert.ok(packages[0].symbols.length);
  const meta = endpoint + "model.json";
  const head = await app.request(meta, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  assert.match(head.headers.get("Cache-Control") ?? "", /revalidate|no-cache/);
  const etag = head.headers.get("ETag");
  assert.ok(etag);
  const headers = { "If-None-Match": etag };
  assert.equal((await app.request(meta, { headers })).status, 304);
  assert.equal((await app.request(meta, { method: "POST" })).status, 405);
});

test("only reader routes get the SPA shell", async () => {
  const deep = await app.request("/docs/catalog/@example~catalog/findBook/2");
  assert.match(await deep.text(), /id="root"/);
  for (const path of [
    endpoint + "missing.json",
    "/api/grain/other/model.json",
    "/assets/absent.js",
    "/server.ts",
  ]) {
    const missing = await app.request(path);
    assert.equal(missing.status, 404, path);
    assert.doesNotMatch(await missing.text(), /id="root"/);
  }
});
