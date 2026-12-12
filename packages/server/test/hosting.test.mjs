import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Hono } from "hono";
import { createGrainClient } from "@graindocs/client";
import { createCloudflareWorker } from "@graindocs/server/cloudflare";
import { createHonoHandler } from "@graindocs/server/hono";
import { createTanStackStartHandlers } from "@graindocs/server/tanstack-start";
import { createNextHandlers } from "@graindocs/server/next";
import { createDirectorySource } from "@graindocs/server/node";

const metadata = "packages/deadbeefdeadbeef-19.json";
const chunk = "chunks/0123456789abcdef-20.json";
const id = { ecosystem: "npm", name: "widget", version: "1.0.0" };
const symbol = {
  id: "widget", name: "Widget", kind: "interface", path: ["Widget"], visibility: "public", release: "public",
  signature: { text: "interface Widget" }, documentation: { markdown: "A widget.", summary: "A widget." },
};
const exported = { path: ["Widget"], target: { target: symbol.id } };
const manifest = { fragment_version: 1, format_version: 1, packages: [{ id, meta: metadata }] };
const pkg = {
  id, language: "typescript", chunks: [chunk], exports: [exported],
  symbols: [{ ...symbol, chunk: 0 }],
};
const model = { format_version: 1, packages: [{ id, language: "typescript", exports: [exported], symbols: [symbol] }] };
const url = "http://grain.test/grain";
const request = (key, init) => new Request(`${url}/${key}`, init);

async function directory(t) {
  const root = await mkdtemp(join(tmpdir(), "grain-host-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function store(root, files) {
  for (const [path, value] of Object.entries(files)) {
    await writeFile(join(root, path), JSON.stringify(value));
  }
}

test("Next route handlers serve JSON and revalidate without opening the body on HEAD or 304", async () => {
  let opens = 0;
  let closes = 0;
  const content = JSON.stringify(manifest);
  const { GET, HEAD } = createNextHandlers({
    basePath: "/grain",
    allowOrigin: "https://docs.test",
    source: key => key === "manifest.json" ? {
      size: Buffer.byteLength(content),
      etag: 'W/"version-1"',
      body: () => { opens++; return content; },
      close: () => { closes++; },
    } : undefined,
  });
  const first = await GET(request("manifest.json"));
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("cache-control"), "public, max-age=0, must-revalidate");
  assert.equal(first.headers.get("access-control-allow-origin"), "https://docs.test");
  assert.deepEqual(await first.json(), manifest);
  const head = await HEAD(request("manifest.json", { method: "HEAD" }));
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), String(content.length));
  assert.equal(await head.text(), "");
  const cached = await GET(request("manifest.json", { headers: { "If-None-Match": '"other", "version-1"' } }));
  assert.equal(cached.status, 304);
  assert.equal(await cached.text(), "");
  assert.equal(opens, 1);
  assert.equal(closes, 2);
  const missing = await GET(request("%2Fetc/passwd"));
  assert.equal(missing.status, 404);
  const unsupported = await GET(request("manifest.json", { method: "POST" }));
  assert.equal(unsupported.status, 405);
  assert.equal(unsupported.headers.get("allow"), "GET, HEAD");
});

test("Hono and the standard client discover fragments and only fetch opened symbols", async t => {
  const root = await directory(t);
  await mkdir(join(root, "packages"));
  await mkdir(join(root, "chunks"));
  await store(root, { "manifest.json": manifest, [metadata]: pkg, [chunk]: [symbol] });
  const files = createDirectorySource(root);
  const served = [];
  const app = new Hono();
  app.all("/grain/*", createHonoHandler({
    basePath: "/grain",
    source: key => { served.push(key); return files(key); },
  }));
  const look = createGrainClient(url, { fetch: (input, init) => app.fetch(new Request(input, init)) });
  assert.deepEqual(await look.packages(), [id]);
  const opened = await look.openPackage(id);
  assert.equal(opened.lookup(["Widget"])[0].symbol.name, "Widget");
  assert.deepEqual(served, ["manifest.json", metadata]);
  const pending = look.symbol(id, symbol.id);
  assert.equal(pending, look.symbol(id, symbol.id));
  assert.deepEqual(await pending, symbol);
  assert.deepEqual(served, ["manifest.json", metadata, chunk]);
  const cached = await app.request(request(chunk));
  assert.equal(cached.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(cached.headers.get("etag"), '"0123456789abcdef-20"');
  await cached.body.cancel();
});

test("the client opens a single model with the same API when a manifest is absent", async t => {
  const root = await directory(t);
  await store(root, { "model.json": model });
  const { GET } = createNextHandlers({ basePath: "/grain", source: createDirectorySource(root) });
  const look = createGrainClient(url, { fetch: (input, init) => GET(new Request(input, init)) });
  assert.deepEqual(await look.packages(), [id]);
  const opened = await look.openPackage(id);
  assert.equal(opened.children()[0].symbol.id, symbol.id);
  assert.deepEqual(await look.resolve(id, { path: ["Widget"], kind: "interface" }), symbol);
  assert.equal(await look.resolve(id, { url: "https://example.com" }), undefined);
  look.refresh();
  assert.deepEqual(await look.symbol(id, symbol.id), symbol);
});

test("a Cloudflare Worker streams R2 artifacts to the standard client", async () => {
  const requested = [];
  let cancelled = 0;
  const files = new Map([
    ["docs/manifest.json", manifest],
    [`docs/${metadata}`, pkg],
    [`docs/${chunk}`, [symbol]],
  ]);
  const env = { API_DOCS: {
    async get(key) {
      requested.push(key);
      if (!files.has(key)) return null;
      const bytes = new TextEncoder().encode(JSON.stringify(files.get(key)));
      let sent = false;
      const body = new ReadableStream({
        pull(controller) {
          if (sent) controller.close();
          else controller.enqueue(bytes);
          sent = true;
        },
        cancel() { cancelled++; },
      });
      return { body, size: bytes.length, httpEtag: '"artifact"' };
    },
  } };
  const worker = createCloudflareWorker({ binding: "API_DOCS", prefix: "docs/", basePath: "/grain", allowOrigin: "*" });
  const client = createGrainClient(url, { fetch: (input, init) => worker.fetch(new Request(input, init), env) });
  assert.deepEqual(await client.packages(), [id]);
  assert.equal((await client.openPackage(id)).lookup(["Widget"])[0].symbol.id, symbol.id);
  assert.deepEqual(requested, ["docs/manifest.json", `docs/${metadata}`]);
  assert.deepEqual(await client.symbol(id, symbol.id), symbol);
  assert.equal(requested.at(-1), `docs/${chunk}`);
  const head = await worker.fetch(request("manifest.json", { method: "HEAD" }), env);
  assert.equal(head.headers.get("etag"), '"artifact"');
  assert.equal(head.headers.get("access-control-allow-origin"), "*");
  assert.equal(head.body, null);
  const revalidated = await worker.fetch(request("manifest.json", { headers: { "If-None-Match": '"artifact"' } }), env);
  assert.equal(revalidated.status, 304);
  assert.equal(cancelled, 2);
  assert.equal((await worker.fetch(request("model.json"), env)).status, 404);
  assert.equal((await worker.fetch(request("other.json"), env)).status, 404);
  assert.equal(requested.at(-1), "docs/model.json");
});

test("directory hosting keeps unrelated files and external symlinks out of artifact routes", async t => {
  const root = await directory(t);
  const outside = await directory(t);
  await store(outside, { "private.json": "private" });
  await store(root, { "unrelated.json": "private" });
  await symlink(join(outside, "private.json"), join(root, "manifest.json"));
  const { GET } = createNextHandlers({ basePath: "/grain", source: createDirectorySource(root) });
  assert.equal((await GET(request("manifest.json"))).status, 404);
  assert.equal((await GET(request("unrelated.json"))).status, 404);
  assert.equal((await GET(new Request("http://grain.test/grain-copy/manifest.json"))).status, 404);
});

test("TanStack Start routes forward request context, nested fragments, and cache validators", async t => {
  const root = await directory(t);
  await mkdir(join(root, "packages"));
  await mkdir(join(root, "chunks"));
  await store(root, { "manifest.json": manifest, [metadata]: pkg, [chunk]: [symbol] });
  const { GET, HEAD } = createTanStackStartHandlers({ basePath: "/grain", source: createDirectorySource(root) });
  const client = createGrainClient(url, { fetch: (input, init) => GET({ request: new Request(input, init) }) });
  assert.deepEqual(await client.symbol(id, symbol.id), symbol);
  const head = await HEAD({ request: request(chunk, { method: "HEAD" }) });
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
  assert.equal(head.headers.get("cache-control"), "public, max-age=31536000, immutable");
  const cached = await GET({ request: request(chunk, { headers: { "If-None-Match": head.headers.get("etag") } }) });
  assert.equal(cached.status, 304);
  assert.equal((await GET({ request: request("private.json") })).status, 404);
});

test("directory responses preserve exact bytes across stream boundaries", async t => {
  const root = await directory(t);
  const { GET } = createNextHandlers({ basePath: "/grain", source: createDirectorySource(root) });
  for (const size of [0, 1, 128 * 1024, 256 * 1024 + 7]) {
    const bytes = Buffer.alloc(size, "Grain");
    await writeFile(join(root, "model.json"), bytes);
    const response = await GET(request("model.json"));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-length"), String(size));
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  }
});
