import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { releaseCrawlerCache } from "./release-crawler.ts";

const id = { ecosystem: "npm", name: "widget", version: "1.0.0" };
const meta = "packages/0000000000000001-0.json";
const chunk = "chunks/0000000000000002-0.json";
const manifest = (path) =>
  JSON.stringify({ fragment_version: 1, format_version: 1, packages: [{ id, meta: path }] });
const symbol = {
  id: "widget", name: "Widget", kind: "class", path: ["Widget"], visibility: "public",
  release: "public", chunk: 0,
};
const index = JSON.stringify({
  id, language: "typescript", exports: [], symbols: [symbol], chunks: [chunk],
});

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "release-crawler-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "packages"));
  await mkdir(join(dir, "chunks"));
  await writeFile(join(dir, "manifest.json"), manifest(meta));
  await writeFile(join(dir, meta), index);
  return dir;
}

test("concurrent opens share navigation until the published manifest changes or disappears", async (t) => {
  const open = releaseCrawlerCache();
  const dir = await fixture(t);
  const view = async () => (await open(dir)).openPackage(id);
  const [first, second] = await Promise.all([view(), view()]);
  assert.equal(first, second);
  assert.equal(first.summary("widget").name, "Widget");
  const replacement = "packages/0000000000000003-0.json";
  await writeFile(join(dir, "manifest.json"), manifest(replacement));
  await assert.rejects(view(), { code: "ENOENT" });
  await writeFile(join(dir, replacement), index.replace("Widget", "Changed"));
  assert.equal((await view()).summary("widget").name, "Changed");
  await rm(join(dir, "manifest.json"));
  assert.equal(await open(dir), undefined);
});

test("the budget includes lazy chunks and an older reader cannot evict a newer snapshot", async (t) => {
  const open = releaseCrawlerCache(Buffer.byteLength(index + manifest(meta)));
  const first = await fixture(t);
  const second = await fixture(t);
  const a = await open(first);
  const b = await open(second);
  assert.notEqual(a, b);
  for (const [dir, crawler] of [[first, a], [second, b]]) {
    await writeFile(join(dir, chunk), JSON.stringify([{
      ...symbol, documentation: { markdown: "", summary: "" }, signature: { text: "class Widget" },
    }]));
    const view = await crawler.openPackage(id);
    assert.equal(await open(second), b);
    assert.equal((await view.symbol("widget")).signature.text, "class Widget");
  }
  assert.notEqual(await open(second), b);
});

test("the last crawler is released after a minute without requests", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const open = releaseCrawlerCache();
  const dir = await fixture(t);
  const first = await open(dir);
  t.mock.timers.tick(60_001);
  assert.notEqual(await open(dir), first);
});

test("offline hosts open the previous registry cache without invoking a generator", async t => {
  const { createHash } = await import("node:crypto");
  const { rename } = await import("node:fs/promises");
  const { openRelease } = await import("./registry.ts");
  const root = await mkdtemp(join(tmpdir(), "registry-offline-"));
  const previous = process.env;
  process.env = { ...previous, GRAIN_REGISTRY_OFFLINE: "1", GRAIN_CACHE_DIR: root, GRAIN_BIN: join(root, "missing") };
  t.after(() => {
    process.env = previous;
    return rm(root, { recursive: true, force: true });
  });
  const legacy = createHash("sha256").update(JSON.stringify([6, "npm", "widget", "1.0.0", null])).digest("hex");
  const dir = await fixture(t);
  await writeFile(join(dir, "dependencies.json"), "{}");
  await rename(dir, join(root, legacy));
  const release = await openRelease(id);
  assert.equal(release.view.summary("widget").name, "Widget");
});
