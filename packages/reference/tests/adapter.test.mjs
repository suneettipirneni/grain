import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { openReference } from "@graindoc/reference/server";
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
  // A route only needs the pack and the export path. No catalog or Worker required.
  const bytes = openPack(pack);
  let reads = 0;
  const view = openReference({
    index: bytes.index,
    block(i) {
      reads++;
      return bytes.block(i);
    },
  });
  const ping = view.resolve("ping");
  assert.equal(ping.name, "ping");
  assert.equal("load" in ping, false);
  assert.equal(reads, 0);
  const symbol = ping.declaration;
  assert.equal(ping.signature, symbol.signature);
  assert.equal(ping.documentation, symbol.documentation);
  assert.equal(reads, 1);
  assert.equal(symbol.name, "ping");
  assert.equal((await Response.json(symbol).json()).name, "ping");
  assert.equal(view.resolve(["ping"], { entryPoint: { path: "./other" } }), undefined);
  const another = openReference(await new Response(pack).arrayBuffer(), { mode: "eager" });
  assert.deepEqual(another.resolve(["ping"]).declaration, symbol);
  const broken = {
    index: bytes.index,
    block() {
      throw Error("bad block");
    },
  };
  assert.throws(() => openReference(broken, { mode: "eager" }), /bad block/);
  assert.throws(() => openReference(broken).resolve("ping").signature, /bad block/);
  assert.equal(view.resolve(["missing"]), undefined);
  assert.equal(view.declaration(symbol.id), symbol);
  const storage = new Map();
  const options = {
    catalog: [pin],
    compiler,
    wasm: new WebAssembly.Module(
      readFileSync(new URL(import.meta.resolve("@graindoc/reference/worker.wasm"))),
    ),
    latestPackage: (path) => (path === url.pathname ? pin : undefined),
    pinnedPackage: () => undefined,
    bucket: {
      get: async (key) => (storage.has(key) ? new Response(storage.get(key)) : null),
      put: async (key, bytes) => storage.set(key, bytes),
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
  const key = data.wire.key;
  assert.deepEqual(storage.get(key), pack);
  assert.equal((await load()).cache, "HIT");
  const opened = await worker().open(pin, { path: ["ping"] }, true, url);
  assert.equal(opened.symbolId, ping.id);
  assert.equal((await opened.view.symbol(opened.symbolId)).name, "ping");
  assert.equal("view" in opened.data, false);
  assert.equal("view" in data, false);
  const read = (key) => worker().servePack(pin.name, new Request(new URL(packUrl(pin.name, key), url)));
  assert.equal((await read("arbitrary")).status, 404);
  assert.deepEqual(new Uint8Array(await (await read(key)).arrayBuffer()), pack);
  assert.match((await read(key)).headers.get("cache-control"), /immutable/);
  assert.equal(downloads, 2);
  storage.clear();
  options.bucket.put = async () => {
    throw Error("offline");
  };
  const failure = await load();
  assert.equal(failure.cache, "BYPASS");
  assert.ok(failure.wire.fallback);
  assert.equal((await read(key)).headers.get("cache-control"), "no-store");
});
