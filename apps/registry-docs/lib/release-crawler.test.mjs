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
  const legacy = createHash("sha256").update(JSON.stringify([7, "npm", "widget", "1.0.0", null])).digest("hex");
  const dir = await fixture(t);
  await writeFile(join(dir, "dependencies.json"), "{}");
  await rename(dir, join(root, legacy));
  const release = await openRelease(id);
  assert.equal(release.view.summary("widget").name, "Widget");
});

test("local npm extraction uses tsrs unless the caller selects a JS compiler", async t => {
  const { prefersNativeCompiler } = await import("./registry.ts");
  const previous = process.env;
  process.env = { ...previous };
  t.after(() => { process.env = previous; });
  delete process.env.GRAIN_TYPESCRIPT_BACKEND;
  delete process.env.GRAIN_TYPESCRIPT;
  assert.equal(prefersNativeCompiler(), true);
  process.env.GRAIN_TYPESCRIPT = "/custom/typescript";
  assert.equal(prefersNativeCompiler(), false);
  process.env.GRAIN_TYPESCRIPT_BACKEND = "tsrs";
  assert.equal(prefersNativeCompiler(), true);
  delete process.env.GRAIN_TYPESCRIPT;
  process.env.GRAIN_TYPESCRIPT_BACKEND = "bridge";
  assert.equal(prefersNativeCompiler(), false);
});

test("every hosted npm install uses pnpm and only Next and Prisma omit optional binaries", async () => {
  const { hostedEnv } = await import("./registry.ts");
  const next = { ...id, name: "next", version: "16.5.1" };
  assert.equal(hostedEnv("/runtime", "/stage", id).GRAIN_TYPESCRIPT_BACKEND, "tsrs");
  assert.equal(hostedEnv("/runtime", "/stage", { ...id, ecosystem: "cargo" }).GRAIN_TYPESCRIPT_BACKEND, undefined);
  assert.equal(hostedEnv("/runtime", "/stage", next).npm_config_omit, "optional");
  const prisma = hostedEnv("/runtime", "/stage", { ...id, name: "prisma" });
  assert.equal(prisma.GRAIN_NPM_INSTALLER, "pnpm");
  assert.equal(prisma.npm_config_omit, "optional");
  for (const name of ["next", "react", "@scope/widget", "discord.js", "date-fns"]) {
    assert.equal(hostedEnv("/runtime", "/stage", { ...id, name }).GRAIN_NPM_INSTALLER, "pnpm");
  }
  for (const ecosystem of ["cargo", "pypi"]) {
    assert.equal(hostedEnv("/runtime", "/stage", { ...id, ecosystem }).GRAIN_NPM_INSTALLER, undefined);
  }
  assert.equal(hostedEnv("/runtime", "/stage", id).npm_config_omit, undefined);
});

test("direct npm declarations build once per subpath and conditional requests use the full release", {
  skip: process.platform === "win32",
}, async t => {
  const previous = process.env;
  const root = await mkdtemp(join(tmpdir(), "grain-entry-"));
  const bin = join(root, "grain.mjs");
  process.env = { ...previous, GRAIN_CACHE_DIR: root, GRAIN_BIN: bin, GRAIN_REGISTRY_OFFLINE: "0" };
  delete process.env.VERCEL;
  delete process.env.GRAIN_ARTIFACT_URL;
  t.after(() => {
    process.env = previous;
    return rm(root, { recursive: true, force: true });
  });
  const { openRelease } = await import("./registry.ts?subpath");
  const entry = { path: "./v10" };
  const data = {
    ...JSON.parse(index),
    exports: [{ path: symbol.path, entry_point: entry, target: { target: symbol.id, path: symbol.path } }],
  };
  await writeFile(bin, `#!/usr/bin/env node
    import { mkdirSync, writeFileSync } from "node:fs";
    if (process.env.GRAIN_NPM_INSTALLER !== "pnpm") process.exit(1);
    const args = process.argv.slice(2);
    const dir = args[args.indexOf("--output") + 1];
    mkdirSync(dir + "/packages");
    writeFileSync(dir + "/manifest.json", ${JSON.stringify(manifest(meta))});
    writeFileSync(dir + "/${meta}", ${JSON.stringify(JSON.stringify(data))});
    writeFileSync(dir + "/dependencies.json", JSON.stringify(args));
  `, { mode: 0o755 });
  const metadata = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ ...id, exports: { "./v10": { types: "./v10.d.ts" } } }));
  const first = await openRelease(id, entry);
  assert.equal(first.graph[first.graph.indexOf("--subpath") + 1], "./v10");
  assert.equal(first.view.lookup(symbol.path, { entryPoint: entry })[0].symbol.name, "Widget");
  assert.equal((await openRelease(id, entry)).view, first.view);
  assert.equal(metadata.mock.callCount(), 1);
  const full = await openRelease(id, { ...entry, conditions: ["import"] });
  assert.equal(full.graph.includes("--subpath"), false);
  assert.equal((await openRelease(id, entry)).view, full.view);
  assert.equal(metadata.mock.callCount(), 2);
});

for (const [name, version, path, kind, signature, entryPoint] of [
  ["next", "16.5.1", "NextConfig", "interface", "export interface NextConfig"],
  ["prisma", "8.0.0-rc.45", "definePrismaConfig", "variable", "const definePrismaConfig: Config", { path: "./config" }],
]) {
  test(`a cold hosted instance opens ${path} from the exact ${name} bundle without extraction`, async t => {
    const { gzipSync } = await import("node:zlib");
    const root = await mkdtemp(join(tmpdir(), "grain-bundle-"));
    const previous = process.env;
    const cwd = process.cwd();
    t.after(() => {
      process.chdir(cwd);
      process.env = previous;
      return rm(root, { recursive: true, force: true });
    });
    process.chdir(root);
    process.env = { ...previous, VERCEL: "1", GRAIN_REGISTRY_OFFLINE: "1", GRAIN_BIN: join(root, "missing") };
    delete process.env.GRAIN_CACHE_DIR;
    const { openRelease, releaseDetails } = await import(`./registry.ts?bundled-${name}`);
    const pkg = { ...id, name, version };
    const dir = join(root, ".grain-runtime", "references", `${name}@${version}`);
    const config = { ...symbol, id: "config", name: path, path: [path], kind };
    const data = {
      ...JSON.parse(index), id: pkg, symbols: [config],
      exports: [{ path: config.path, entry_point: entryPoint, target: { path: config.path, target: config.id, absolute: true } }],
    };
    await mkdir(join(dir, "packages"), { recursive: true });
    await mkdir(join(dir, "chunks"));
    await writeFile(join(dir, "manifest.json"), JSON.stringify({
      fragment_version: 1, format_version: 1, packages: [{ id: pkg, meta }],
    }));
    await writeFile(join(dir, "dependencies.json"), "{}");
    await writeFile(join(dir, "details.json"), JSON.stringify({ description: name }));
    await writeFile(join(dir, meta + ".gz"), gzipSync(JSON.stringify(data)));
    await writeFile(join(dir, chunk + ".gz"), gzipSync(JSON.stringify([{
      ...config, documentation: { markdown: "", summary: "" }, signature: { text: signature },
    }])));
    const { view } = await openRelease(pkg, entryPoint);
    const found = view.lookup([path], { entryPoint })[0].symbol;
    assert.equal((await view.symbol(found.id)).signature.text, signature);
    assert.equal((await releaseDetails(pkg)).description, name);
    assert.deepEqual(await releaseDetails({ ...pkg, version: "0.0.1" }), {});
  });
}

test("a recently used package survives switching between releases within the shared byte budget", async t => {
  const first = await fixture(t);
  const second = await fixture(t);
  const third = await fixture(t);
  const open = releaseCrawlerCache(2 * Buffer.byteLength(manifest(meta)));
  const a = await open(first);
  const b = await open(second);
  assert.equal(await open(first), a);
  await open(third);
  assert.equal(await open(first), a);
  assert.notEqual(await open(second), b);
});

test("signed artifacts restore across isolated hosts without a generator and reject altered or replayed bytes", async t => {
  const { createHash } = await import("node:crypto");
  const { artifactStore } = await import("./artifact-store.ts");
  const { openRelease } = await import("./registry.ts?shared");
  const previous = process.env;
  const root = await mkdtemp(join(tmpdir(), "grain-shared-"));
  process.env = {
    ...previous, GRAIN_ARTIFACT_TOKEN: "fixture", GRAIN_ARTIFACT_URL: "https://store.invalid/releases/",
    GRAIN_CACHE_DIR: root, GRAIN_BIN: join(root, "missing"), GRAIN_REGISTRY_OFFLINE: "0",
  };
  t.after(() => {
    process.env = previous;
    return rm(root, { recursive: true, force: true });
  });
  const key = createHash("sha256").update(JSON.stringify(["registry-cache-v2", "tsrs-pnpm-v2", "npm", "widget", "1.0.0", null])).digest("hex");
  const store = artifactStore(key);
  const dir = await fixture(t);
  await writeFile(join(dir, "dependencies.json"), "{}");
  await writeFile(join(dir, chunk), JSON.stringify([{
    ...symbol, documentation: { markdown: "", summary: "" }, signature: { text: "class Widget" },
  }]));
  let object, reads = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.headers.authorization, "Bearer fixture");
    assert.equal(init.redirect, "error");
    if (init.method === "PUT") {
      assert.equal(url.href, "https://store.invalid/releases/v1/" + key);
      object = init.body;
      return new Response(null, { status: 201 });
    }
    reads++;
    return new Response(object);
  });
  await store.publish(dir);
  const [a, b] = await Promise.all([openRelease(id), openRelease(id)]);
  assert.equal(reads, 1);
  assert.equal(a.view, b.view);
  assert.equal((await a.view.symbol("widget")).signature.text, "class Widget");
  const bad = join(root, "wrong");
  assert.equal(await artifactStore("other").restore(root, bad), false);
  object[34] ^= 1;
  assert.equal(await store.restore(root, bad), false);
  const { readdir } = await import("node:fs/promises");
  assert.deepEqual(await readdir(root), [key]);
  process.env.GRAIN_REGISTRY_OFFLINE = "1";
  assert.equal(artifactStore(key), undefined);
});
