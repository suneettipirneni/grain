import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { buildPin, compiler } from "@graindoc/reference/build";
import { createCloudflareAdapter } from "@graindoc/reference/cloudflare";
import { packUrl } from "@graindoc/reference/paths";
import { inflate, openPack } from "@graindoc/reference/pack";

test("the Worker and Node publish the same pack and a fresh isolate can hydrate it", async (t) => {
  const pin = { name: "fixture", version: "1.2.3", entry: "." };
  const url = new URL("https://docs.example/npm/fixture");
  const tar = Buffer.alloc(2048);
  const text = "export declare function ping(): string;";
  tar.write("package/index.d.ts");
  tar.write(text.length.toString(8), 124);
  tar.write("0", 156);
  tar.write(text, 512);
  const archive = gzipSync(tar);
  const dist = {
    tarball: "https://registry.npmjs.org/fixture/-/fixture-1.2.3.tgz",
    integrity: "sha512-" + createHash("sha512").update(archive).digest("base64"),
  };
  let downloads = 0;
  t.mock.method(globalThis, "fetch", async (input) => {
    if (String(input) === dist.tarball) {
      downloads++;
      return new Response(archive);
    }
    assert.match(input, /^https:\/\/registry\.npmjs\.org\/fixture\/(latest|1\.2\.3)$/);
    return Response.json({ ...pin, types: "index.d.ts", dist });
  });
  await assert.rejects(buildPin({ ...pin, version: "latest" }), /exact release/);
  const { pack, index } = await buildPin(pin);
  assert.deepEqual(await inflate(index), await inflate(openPack(pack).index));
  const jobs = [];
  const storage = new Map();
  const caches = new Map();
  const options = {
    catalog: [pin],
    compiler,
    build: "test",
    wasm: new WebAssembly.Module(
      readFileSync(new URL(import.meta.resolve("@graindoc/reference/worker.wasm"))),
    ),
    latestPackage: (path) => (path === url.pathname ? pin : undefined),
    pinnedPackage: () => undefined,
    waitUntil: (job) => jobs.push(job),
    bucket: {
      get: async (key) => (storage.has(key) ? new Response(storage.get(key)) : null),
      put: async (key, bytes) => storage.set(key, bytes),
    },
    caches: {
      open: async (name) => {
        if (!caches.has(name)) caches.set(name, new Map());
        const store = caches.get(name);
        return {
          match: async (req) => store.get(req.url)?.clone(),
          put: async (req, res) => store.set(req.url, res),
        };
      },
    },
  };
  const worker = () => createCloudflareAdapter(options);
  const load = () => worker().generate(pin, { path: [] }, true, url);
  await assert.rejects(
    worker().generate({ ...pin, name: "unlisted" }, { path: [] }, true, url),
    /Unknown release/,
  );
  const data = await load();
  assert.equal(data.cache, "MISS");
  await Promise.all(jobs);
  const key = data.wire.key;
  assert.deepEqual(storage.get(key), pack);
  caches.clear();
  assert.equal((await load()).cache, "HIT");
  await Promise.all(jobs);
  assert.equal((await load()).cache, "EDGE");
  const read = (key) => worker().servePack(pin.name, new Request(new URL(packUrl(pin.name, key), url)));
  assert.equal((await read("arbitrary")).status, 404);
  assert.deepEqual(new Uint8Array(await (await read(key)).arrayBuffer()), pack);
  assert.equal(downloads, 2);
});
