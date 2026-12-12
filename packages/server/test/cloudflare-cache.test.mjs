import assert from "node:assert/strict";
import test from "node:test";
import { createCloudflareWorker } from "@graindocs/server/cloudflare";

test("the Cloudflare edge cache reuses immutable fragments and reads the current manifest", async t => {
  const entries = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, "caches");
  Object.defineProperty(globalThis, "caches", { configurable: true, value: { default: {
    async match(request) {
      const entry = entries.get(request.url);
      if (!entry) return undefined;
      if (request.headers.get("If-None-Match") === entry.headers.get("ETag")) {
        return new Response(null, { status: 304, headers: entry.headers });
      }
      return new Response(entry.text, { headers: entry.headers });
    },
    async put(request, response) {
      entries.set(request.url, { text: await response.text(), headers: response.headers });
    },
  } } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "caches", original);
    else delete globalThis.caches;
  });

  const chunk = "chunks/0123456789abcdef-2.json";
  const requests = [];
  let manifest = '{"packages":[]}';
  const env = { GRAIN_DOCS: {
    async get(key) {
      requests.push(key);
      const text = key.endsWith("/manifest.json") ? manifest : key.endsWith(chunk) ? "[]" : undefined;
      if (text === undefined) return null;
      return { body: new Response(text).body, size: Buffer.byteLength(text), httpEtag: '"current"' };
    },
  } };
  const options = { basePath: "/grain", cacheImmutable: true };
  const worker = createCloudflareWorker({ ...options, prefix: "docs" });
  async function fetch(path, init, adapter = worker) {
    const pending = [];
    const response = await adapter.fetch(new Request(`https://example.test/grain/${path}`, init), env, {
      waitUntil: promise => pending.push(promise),
    });
    const text = await response.text();
    await Promise.all(pending);
    return { status: response.status, etag: response.headers.get("ETag"), text };
  }

  const first = await fetch(chunk);
  assert.equal(first.status, 200);
  assert.deepEqual(await fetch(chunk + "?ignored=1"), first);
  assert.equal((await fetch(chunk, { headers: { "If-None-Match": first.etag } })).status, 304);
  assert.deepEqual(requests, [`docs/${chunk}`]);
  assert.equal((await fetch("manifest.json")).text, manifest);
  manifest = '{"packages":[],"revision":2}';
  assert.equal((await fetch("manifest.json")).text, manifest);
  assert.deepEqual(requests.slice(1), ["docs/manifest.json", "docs/manifest.json"]);

  const other = createCloudflareWorker({ ...options, prefix: "other" });
  assert.equal((await fetch(chunk, undefined, other)).status, 200);
  assert.equal(requests.at(-1), `other/${chunk}`);
  assert.equal((await fetch(chunk, { method: "POST" })).status, 405);
  assert.equal((await fetch("packages/aaaaaaaaaaaaaaaa-2.json")).status, 404);
  assert.equal(entries.size, 2);
});
