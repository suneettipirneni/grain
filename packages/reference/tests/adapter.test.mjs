import { sqlite } from "@graindoc/client/sqlite";
import { packageReader } from "@graindoc/reference/server";
import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { npmPage, provideRelease } from "@graindoc/reference/client/npm/release";
import { declarations } from "@graindoc/reference/client/npm/archive";
import { buildPin } from "@graindoc/reference/build";

test("the worker produces a model that can be queried directly by ID", async (t) => {
  const pin = { name: "fixture", version: "1.2.3", entry: "." };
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
  const model = await buildPin(pin);
  const db = await sqlite(":memory:");
  t.after(() => db.close());
  await db.save(model);
  const reader = packageReader(db, "fixture@1.2.3");
  const article = await reader.getArticle("ping");
  assert.match(article.declaration.signature.text, /ping/);
  assert.equal(downloads, 1);
});

test("the browser and server use the same bounded archive reader", () => {
  function file(path, text) {
    const block = Buffer.alloc(512 + Math.ceil(text.length / 512) * 512);
    block.write(path);
    block.write(text.length.toString(8), 124);
    block.write("0", 156);
    block.write(text, 512);
    return block;
  }
  const archive = Buffer.concat([
    file("pkg/index.d.ts", "export {};"),
    file("pkg/src/index.js", "/** Docs */"),
    file("pkg/large.js", "a".repeat(2 * 1024 * 1024 + 1)),
    file("pkg/node_modules/private/index.d.ts", "ignored"),
    file("../invalid.js", "ignored"),
  ]);
  const sources = [];
  const result = declarations(archive, (name, text) => sources.push([name, text]));
  assert.deepEqual({ ...result }, { "index.d.ts": "export {};" });
  assert.deepEqual(result, declarations(archive));
  assert.deepEqual(sources, [["src/index.js", "/** Docs */"]]);
});

test("provided releases expose one ready promise and stale cleanup cannot unbind a newer release", async () => {
  const id = { name: "pkg", version: "1.0.0", ecosystem: "npm" };
  const release = { id, view: {}, graph: {} };
  const first = provideRelease({ release, details: {} });
  const second = provideRelease({ release, details: { description: "new" } });
  first();
  try {
    const page = npmPage(id);
    assert.equal(npmPage(id), page);
    assert.deepEqual(await page, { status: "ready", release, details: { description: "new" } });
  } finally {
    second();
  }
});
