import assert from "node:assert/strict";
import test from "node:test";
import { publishApiChanges } from "@graindocs/client/publish";
import { createGrainServerClient } from "@graindocs/client/server";
import { createCloudflareWorker } from "@graindocs/server/cloudflare";

function fragment(folder, data) {
  const text = JSON.stringify(data);
  const bytes = new TextEncoder().encode(text);
  let hash = 0xcbf29ce484222325n;
  for (const byte of bytes) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  return [`${folder}/${hash.toString(16).padStart(16, "0")}-${bytes.length}.json`, text];
}

function dataset(description, compact = false, invalid = false) {
  const id = { ecosystem: "npm", name: "widget", version: "1.0.0" };
  const symbols = ["Widget", "Options"].map(name => ({
    id: name, name, kind: "interface", path: [name], release: "public", visibility: "public",
    signature: { text: `interface ${name}` },
    documentation: { markdown: "", summary: name === "Widget" ? description : "" },
  }));
  const chunks = symbols.map(symbol => fragment("chunks", [symbol]));
  const shared = {
    id, language: "typescript", chunks: chunks.map(([path]) => path),
    exports: symbols.map(symbol => ({ path: symbol.path, target: { target: symbol.id } })),
  };
  const meta = fragment("packages", {
    ...shared,
    symbols: symbols.map(({ signature, documentation, ...symbol }, chunk) => ({ ...symbol, chunk })),
  });
  const index = compact ? fragment("packages", {
    ...shared, index_version: 1, strings: ["Widget", "Options", "interface"],
    symbols: symbols.map(({ id }, chunk) => [id, chunk, 2, [chunk], null, invalid ? 12 : 15, null, chunk]),
  }) : undefined;
  const manifest = JSON.stringify({
    fragment_version: 1, format_version: 1, packages: [{ id, meta: meta[0], index: index?.[0] }],
  });
  return new Map([["manifest.json", manifest], meta, ...chunks, ...(index ? [index] : [])]);
}

function publisher() {
  const files = new Map();
  const pending = [];
  let revision = 0;
  const bucket = {
    async get(path) {
      const object = files.get(path);
      if (!object) return null;
      const response = new Response(object.text);
      return { ...object, size: Buffer.byteLength(object.text), body: response.body, text: () => response.text() };
    },
    async head(path) { return files.get(path) ?? null; },
    async put(path, text, { onlyIf }) {
      const current = files.get(path)?.httpEtag;
      if (onlyIf.has("If-None-Match") && current) return null;
      if (onlyIf.has("If-Match") && onlyIf.get("If-Match") !== current) return null;
      const object = { text, httpEtag: `"${++revision}"` };
      files.set(path, object);
      return object;
    },
  };
  const worker = createCloudflareWorker({ basePath: "/grain", prefix: "docs", publishTokenBinding: "TOKEN" });
  const env = { GRAIN_DOCS: bucket, TOKEN: "test-only" };
  const base = "https://docs.test/grain/";
  const fetch = (url, init) => {
    if (init?.method === "POST") pending.push(JSON.parse(init.body));
    return worker.fetch(new Request(url, init), env);
  };
  const publish = files => publishApiChanges(base, async path => files.get(path), { token: env.TOKEN, fetch });
  return { publish, fetch, pending, files, base, token: env.TOKEN };
}

test("Worker publishing reuses unchanged files, rejects stale updates, and preserves the published manifest", async () => {
  const { publish, fetch, pending, files, base, token } = publisher();
  const first = dataset("Created.");
  const next = dataset("Updated.");
  assert.equal((await publish(first)).changed, 3);
  const updated = await publish(next);
  assert.equal(updated.changed, 2);
  assert.equal(pending.at(-1).files.length, 1);
  assert.equal(pending.at(-1).indexes.length, 1);
  assert.equal((await publish(next)).changed, 0);
  const post = (payload, credential) => fetch(new URL("publish", base), {
    method: "POST",
    headers: { Authorization: `Bearer ${credential}` },
    body: JSON.stringify(payload),
  });
  assert.equal((await post(pending[0], "wrong")).status, 401);
  assert.equal((await post(pending[0], token)).status, 409);
  const invalid = { ...pending[0], base: updated.etag, files: pending[0].files.map(([path]) => [path, "{}"]) };
  assert.equal((await post(invalid, token)).status, 400);
  assert.equal(files.get("docs/manifest.json").text, next.get("manifest.json"));
  const empty = new Map([["manifest.json", '{"fragment_version":1,"format_version":1,"packages":[]}']]);
  assert.equal((await publish(empty)).changed, 0);
  assert.equal(files.get("docs/manifest.json").text, empty.get("manifest.json"));
  assert.equal([...files.keys()].length, 6);
});

test("publishing upgrades a legacy dataset, patches both indexes, and rejects a mismatched index", async () => {
  const { publish, fetch, pending, files, base } = publisher();
  assert.equal((await publish(dataset("Created."))).changed, 3);
  assert.equal((await publish(dataset("Created.", true))).changed, 1);
  const next = dataset("Updated.", true);
  assert.equal((await publish(next)).changed, 3);
  assert.equal(pending.at(-1).files.length, 1);
  assert.equal(pending.at(-1).indexes.length, 2);
  await assert.rejects(publish(dataset("Invalid.", true, true)), error =>
    error.status === 400 && /indexes disagree/.test(error.message));
  assert.equal(files.get("docs/manifest.json").text, next.get("manifest.json"));
  const paths = [];
  const client = createGrainServerClient(base, { fetch: (url, init) => {
    paths.push(url.pathname);
    return fetch(url, init);
  } });
  const [id] = await client.packages();
  assert.equal((await client.symbol(id, "Widget")).documentation.summary, "Updated.");
  const [entry] = JSON.parse(next.get("manifest.json")).packages;
  assert.ok(paths.includes("/grain/" + entry.index));
  assert.ok(!paths.includes("/grain/" + entry.meta));
});

test("publishing validates prefetch changes against the package chunk table", async () => {
  const { publish, files } = publisher();
  const original = dataset("Created.", true);
  await publish(original);
  const manifest = JSON.parse(original.get("manifest.json"));
  const [entry] = manifest.packages;
  const [chunk] = JSON.parse(original.get(entry.meta)).chunks;
  entry.prefetch = { chunks: [chunk], routes: { '["widget"]': [0] } };
  const updated = JSON.stringify(manifest);
  original.set("manifest.json", updated);
  assert.equal((await publish(original)).changed, 0);
  assert.equal(files.get("docs/manifest.json").text, updated);
  entry.prefetch.chunks[0] = "chunks/ffffffffffffffff-100.json";
  original.set("manifest.json", JSON.stringify(manifest));
  await assert.rejects(publish(original), error => error.status === 400 && /Prefetch references a chunk outside/.test(error.message));
  assert.equal(files.get("docs/manifest.json").text, updated);
});

test("publishing reconciles route indexes without changing the canonical index", async () => {
  const { publish, fetch, files, base, pending } = publisher();
  const source = dataset("Created.");
  await publish(source);
  const manifest = JSON.parse(source.get("manifest.json"));
  const [entry] = manifest.packages;
  const canonical = JSON.parse(source.get(entry.meta));
  const scoped = { ...canonical, exports: canonical.exports.slice(0, 1), symbols: canonical.symbols.slice(0, 1) };
  const route = fragment("packages", scoped);
  entry.routes = { '["widget"]': route[0] };
  source.set(route[0], route[1]);
  source.set("manifest.json", JSON.stringify(manifest));
  assert.equal((await publish(source)).changed, 1);
  assert.equal(pending.at(-1).files.length, 1);
  const view = await createGrainServerClient(base, { fetch }).openRoute(entry.id, ["Widget"]);
  assert.equal(view.scoped, true);
  assert.equal((await view.package.symbol("Widget")).documentation.summary, "Created.");
  const published = files.get("docs/manifest.json").text;
  const invalid = fragment("packages", { ...scoped, symbols: [{ ...scoped.symbols[0], name: "Wrong" }] });
  source.set(invalid[0], invalid[1]);
  entry.routes['["widget"]'] = invalid[0];
  source.set("manifest.json", JSON.stringify(manifest));
  await assert.rejects(publish(source), error => error.status === 400 && /Route index disagrees/.test(error.message));
  assert.equal(files.get("docs/manifest.json").text, published);
  delete entry.routes;
  source.set("manifest.json", JSON.stringify(manifest));
  assert.equal((await publish(source)).changed, 0);
});

test("publishing validates an overview changed independently of the canonical index", async () => {
  const { publish, files } = publisher();
  const source = dataset("Overview.");
  await publish(source);
  const manifest = JSON.parse(source.get("manifest.json"));
  const [entry] = manifest.packages;
  const canonical = JSON.parse(source.get(entry.meta));
  const overview = fragment("packages", { ...canonical, diagnostics: [] });
  entry.overview = overview[0];
  source.set(overview[0], overview[1]);
  source.set("manifest.json", JSON.stringify(manifest));
  assert.equal((await publish(source)).changed, 1);
  const published = files.get("docs/manifest.json").text;
  const invalid = fragment("packages", { ...canonical, exports: canonical.exports.slice(0, 1) });
  entry.overview = invalid[0];
  source.set(invalid[0], invalid[1]);
  source.set("manifest.json", JSON.stringify(manifest));
  await assert.rejects(publish(source), error => error.status === 400 && /Overview index disagrees/.test(error.message));
  assert.equal(files.get("docs/manifest.json").text, published);
});
