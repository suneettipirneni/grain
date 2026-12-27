import { sqlite } from "@graindoc/client/sqlite";
import { packageReader } from "@graindoc/reference/server";
import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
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
