import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { parsePackageMeta, parseSymbolChunk } from "@graindoc/model";
import { createNpmClient, resolveNpmRelease, npmAddress } from "@graindoc/npm";
import { extractNpm } from "@graindoc/npm/extract";
import { fallback } from "../dist/typescript-fallback.js";
import { bounded, declarations } from "../dist/archive.js";
import { choose, entries } from "../dist/entries.js";

function member(name, content, type = "0") {
  const body = Buffer.from(content);
  const data = Buffer.alloc(512 + Math.ceil(body.length / 512) * 512);
  data.write(name);
  data.write(body.length.toString(8).padStart(11, "0"), 124);
  data.write(type, 156);
  body.copy(data, 512);
  return data;
}

test("the npm worker keeps only inert declaration files under their archive root", () => {
  const input = Buffer.concat([
    member("react/index.d.ts", "export type A = string;"),
    member("react/dist/index.d.mts", "ESM"),
    member("react/dist/index.d.cts", "CJS"),
    member("react/scripts.js", "throw 1"),
    member("react/../invalid.d.ts", "outside"),
    member("react/link.d.ts", "symbolic link", "2"),
    member("react/test.d.ts.map", "{}"),
  ]);
  assert.deepEqual(
    { ...declarations(input) },
    { "index.d.ts": "export type A = string;", "dist/index.d.mts": "ESM", "dist/index.d.cts": "CJS" },
  );
  assert.throws(() => declarations(input.subarray(0, 514)), /Invalid npm/);
});

test("browser download limits also apply to streams without a content length", async () => {
  await assert.rejects(bounded(new Blob(["large"]).stream(), 4), /exceeds/);
});

test("browser entry resolution preserves nested import and require targets and wildcards", () => {
  const files = { "index.d.ts": "", "foo.d.mts": "", "foo.d.cts": "", "lib/a.d.ts": "", "lib/b.d.ts": "" };
  const list = entries(
    {
      types: "./index.d.ts",
      exports: {
        "./foo": { import: { types: "./foo.d.mts" }, require: { types: "./foo.d.cts" } },
        "./lib/*": "./lib/*.js",
      },
    },
    files,
  );
  assert.equal(choose(list)?.file, "index.d.ts");
  assert.equal(choose(list, { path: "./foo", conditions: ["import"] })?.file, "foo.d.mts");
  assert.equal(choose(list, { path: "./foo", conditions: ["require"] })?.file, "foo.d.cts");
  assert.equal(choose(list, { path: "./lib/b" })?.file, "lib/b.d.ts");
  assert.equal(choose(list, { path: "./missing" }), undefined);
});

const registry = "https://registry.npmjs.org/";
const id = npmAddress("@example/lib", "1.2.3");

function archive(path, ...items) {
  const body = gzipSync(Buffer.concat(items));
  const integrity = "sha512-" + createHash("sha512").update(body).digest("base64");
  return { body, dist: { tarball: registry + path, integrity } };
}

test("tag resolution checks identity and skips the network for exact versions", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, registry + "%40example%2Flib/latest");
    return Response.json(id);
  });
  assert.deepEqual(await resolveNpmRelease(id), id);
  await assert.rejects(extractNpm({ ...id, version: "latest" }), /exact npm/);
  await assert.rejects(resolveNpmRelease({ ...id, name: "../bad" }), /Invalid npm/);
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(await resolveNpmRelease({ ...id, version: "latest" }), id);
  fetch.mock.mockImplementation(async () => Response.json({ ...id, name: "other" }));
  await assert.rejects(resolveNpmRelease({ ...id, version: "latest" }), /Unexpected/);
});

test("failed downloads are retried and only verified registry tarballs are read", async (t) => {
  const pkg = npmAddress("bad", "2.0.0");
  const file = archive("bad.tgz", member("package/index.d.ts", "export type A = string;"));
  let dist = { tarball: "https://example.com/bad.tgz" };
  const fetch = t.mock.method(globalThis, "fetch", async (url) => {
    if (String(url) === file.dist.tarball) return new Response(file.body);
    return Response.json({ ...pkg, dist });
  });
  await assert.rejects(extractNpm(pkg), /Unsupported npm archive host/);
  assert.equal(fetch.mock.callCount(), 1);
  dist = { ...file.dist, integrity: "sha512-wrong" };
  await assert.rejects(extractNpm(pkg), /integrity mismatch/);
});

test("scoped @types fallback shares downloads and preserves the requested package in Grain fragments", async (t) => {
  const js = archive("a.tgz", member("package/index.js", "throw Error()"));
  const types = archive(
    "b.tgz",
    member("example__lib/index.d.ts", "export declare const answer: number;"),
    member("example__lib/sub.d.ts", "export type Sub = string;"),
  );
  const provider = { name: "@types/example__lib", version: "1.2.9", dist: types.dist };
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    switch (String(url).slice(registry.length)) {
      case "%40example%2Flib/1.2.3":
        return Response.json({
          ...id,
          dependencies: { a: "^1.0.0", b: "3.0.0" },
          dist: js.dist,
          homepage: "javascript:bad",
        });
      case "%40types%2Fexample__lib":
        return Response.json({
          versions: { "1.2.9": provider, "1.3.0": { ...provider, version: "1.3.0", dist: {} } },
        });
      case "a.tgz":
        return new Response(js.body);
      case "b.tgz":
        return new Response(types.body);
      default:
        assert.fail(String(url));
    }
  });
  const [root, sub] = await Promise.all([extractNpm(id), extractNpm(id, { path: "./sub" })]);
  assert.equal(fetch.mock.callCount(), 4);
  assert.equal(root.details.homepage, undefined);
  assert.deepEqual(
    root.graph.dependencies.map((x) => x.to.version),
    ["latest", "3.0.0"],
  );
  assert.deepEqual(root.meta.extensions.registry.declarations, {
    name: provider.name,
    version: provider.version,
  });
  assert.equal(root.meta.extensions.registry.simplified, false);
  assert.deepEqual(parsePackageMeta(root.meta).id, id);
  assert.ok(parseSymbolChunk(root.chunks[0]).some((symbol) => symbol.name === "answer"));
  assert.equal(sub.meta.exports[0].entry_point.path, "./sub");
  assert.match((await extractNpm(id, { path: "./nope" })).message, /unavailable/);
});

test("the TypeScript fallback follows local reexports and excludes private members", () => {
  const pkg = fallback(id, "index.d.ts", {
    "index.d.ts": "export { Client } from './lib';",
    "lib.d.ts": "export declare class Client { private token: string; login(): void; }",
  });
  assert.deepEqual(
    pkg.symbols.map((x) => x.name),
    ["Client", "login"],
  );
});

test("worker replies can arrive out of order and a reset waits for outstanding jobs", async (t) => {
  const workers = [];
  const client = createNpmClient(() => {
    const worker = {
      postMessage(job) {
        this.job = job;
      },
      terminate() {
        this.stopped = true;
      },
    };
    workers.push(worker);
    return worker;
  });
  t.after(client.stop);
  assert.equal(workers.length, 0);
  const a = client.generate(id);
  const worker = workers[0];
  const first = worker.job;
  const b = client.generate(id, { path: "./sub" });
  worker.onmessage({ data: { key: worker.job.key, value: { message: "sub" }, reset: true } });
  assert.equal((await b).message, "sub");
  assert.ok(!worker.stopped);
  worker.onmessage({ data: { key: first.key, error: "no root" } });
  await assert.rejects(a, /no root/);
  assert.ok(worker.stopped);
  const retry = client.generate(id);
  workers[1].onerror();
  await assert.rejects(retry, /stopped/);
});
