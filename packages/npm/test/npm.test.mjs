import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { Package, Declaration, Export, Method, select, eq, on } from "@graindoc/aql";
import { createNpmDatabase, resolveNpmRelease } from "@graindoc/npm";
import { createNpmWorker } from "@graindoc/npm/browser";
import { npmAddress } from "@graindoc/npm/address";
import { openNpmDatabase, saveNpmPackages } from "@graindoc/npm/sqlite";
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
  const version = select({ version: Package.version }).from(Package);
  assert.deepEqual(await createNpmDatabase([id]).get(version), { version: id.version });
  assert.throws(() => createNpmDatabase([{ name: "../bad" }]), /Invalid npm/);
  assert.throws(() => createNpmDatabase([id, id]), /unique npm alias/);
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(await resolveNpmRelease(id), id);
  assert.equal(fetch.mock.callCount(), 0);
  const tag = { ...id, version: "latest" };
  assert.deepEqual(await resolveNpmRelease(tag), id);
  assert.equal(fetch.mock.callCount(), 1);
  const tags = [{ name: id.name }];
  assert.deepEqual(await createNpmDatabase(tags).get(version), { version: id.version });
  fetch.mock.mockImplementation(async () => Response.json({ ...id, name: "other" }));
  await assert.rejects(createNpmDatabase(tags).get(version), /Unexpected/);
  await assert.rejects(resolveNpmRelease(tag), /Unexpected/);
  await assert.rejects(resolveNpmRelease({ ...tag, ecosystem: "cargo" }), /Invalid npm/);
});

test("failed downloads are retried and only verified registry tarballs are read", async (t) => {
  const pkg = npmAddress("bad", "2.0.0");
  const file = archive("bad.tgz", member("package/index.d.ts", "export type A = string;"));
  let dist = { tarball: "https://example.com/bad.tgz" };
  const fetch = t.mock.method(globalThis, "fetch", async (url) => {
    if (String(url) === file.dist.tarball) return new Response(file.body);
    return Response.json({ ...pkg, dist });
  });
  const db = createNpmDatabase([pkg]);
  await assert.rejects(db.all(select(Declaration)), /Unsupported npm archive host/);
  assert.equal(fetch.mock.callCount(), 1);
  dist = { ...file.dist, integrity: "sha512-wrong" };
  await assert.rejects(db.all(select(Declaration)), /integrity mismatch/);
});

test("scoped @types fallback shares downloads and preserves the requested package in the API model", async (t) => {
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
  const db = createNpmDatabase([
    { ...id, alias: "root" },
    { ...id, entryPoint: { path: "./sub" }, alias: "sub" },
  ]);
  const info = select({ metadata: Package.metadata }).from(Package);
  const [packages, exports] = await Promise.all([db.all(info), db.all(select(Export))]);
  assert.equal(fetch.mock.callCount(), 4);
  const root = packages[0].metadata;
  assert.equal(root.details.homepage, undefined);
  assert.deepEqual(root.dependencies, { a: "^1.0.0", b: "3.0.0" });
  assert.deepEqual(root.declarations, { name: provider.name, version: provider.version });
  assert.ok(!root.simplified);
  const answer = await db.get(select(Declaration).where(eq(Declaration.name, "answer")));
  assert.equal(answer.package.name, id.name);
  assert.equal(answer.package.alias, "root");
  assert.ok(exports.some((row) => row.entryPoint === "./sub" && row.package.alias === "sub"));
  const missing = createNpmDatabase([{ ...id, entryPoint: { path: "./nope" } }]);
  assert.match((await missing.get(info)).metadata.message, /unavailable/);
  assert.deepEqual(await missing.all(select(Declaration)), []);
});

test("existing SQLite databases persist multiple AQL releases and roll back conflicts", async (t) => {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  sql.exec(
    "PRAGMA user_version=42; CREATE TABLE packages(id INTEGER); BEGIN; INSERT INTO packages VALUES (1)",
  );
  const file = archive(
    "sdk.tgz",
    member("package/index.d.ts", "export declare class Client { login(): void; }"),
  );
  const fetch = t.mock.method(globalThis, "fetch", async (url) =>
    String(url) === file.dist.tarball
      ? new Response(file.body)
      : Response.json({ name: "sdk", version: url.split("/").at(-1), dist: file.dist }),
  );
  const releases = [
    { name: "sdk", version: "1.0.0", alias: "previous" },
    { name: "sdk", version: "2.0.0", alias: "current" },
  ];
  const db = createNpmDatabase(releases);
  const current = select(Package).where(eq(Package.alias, "current"));
  const methods = select(Method).from(current.membersOf("Client"));
  const query = select(Export)
    .from(current)
    .innerJoin(select(Declaration).from(current), on(Export.symbolId, Declaration.symbolId));
  const expected = await db.all(methods);
  assert.equal(expected[0].name, "login");
  assert.equal(fetch.mock.callCount(), 2);
  await saveNpmPackages(sql, releases);
  await assert.rejects(saveNpmPackages(sql, [{ ...releases[0], alias: "temporary" }, releases[1]]), /UNIQUE/);
  assert.equal(sql.isTransaction, true);
  sql.exec("COMMIT");
  assert.equal(sql.prepare("SELECT id FROM packages").get().id, 1);
  assert.equal(sql.prepare("PRAGMA user_version").get().user_version, 42);
  const joined = await db.all(query);
  assert.ok(joined.length);
  fetch.mock.mockImplementation(() => assert.fail("must be offline"));
  const saved = openNpmDatabase(sql);
  assert.deepEqual(
    (await saved.all(select(Package))).map((p) => p.alias),
    ["previous", "current"],
  );
  assert.deepEqual(await saved.all(methods), expected);
  assert.deepEqual(await saved.all(query), joined);
  assert.deepEqual(await saved.batch([methods, methods]), [expected[0], expected[0]]);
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

test("a trapped compiler keeps the fallback catalog for subsequent AQL reads", async (t) => {
  const workers = [];
  const client = createNpmWorker(() => {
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
  const db = client.database([id]);
  const a = db.get(select(Package));
  const worker = workers[0];
  const first = worker.job;
  const b = db.get(select(Declaration));
  worker.onmessage({ data: { key: worker.job.key, value: { message: "sub" }, reset: true } });
  assert.equal((await b).message, "sub");
  assert.ok(!worker.stopped);
  worker.onmessage({ data: { key: first.key, error: "no root" } });
  await assert.rejects(a, /no root/);
  const lookup = db.get(select(Declaration));
  assert.equal(workers.length, 1);
  worker.onmessage({ data: { key: worker.job.key, value: undefined } });
  assert.equal(await lookup, undefined);
  const next = client.database([{ name: "next" }]);
  const retry = next.get(select(Package));
  assert.ok(worker.stopped);
  workers[1].onerror();
  await assert.rejects(retry, /stopped/);
});

test("explicit extraction returns a reusable model, including scoped package identity", async t => {
  const {extract}=await import("@graindoc/npm");
  const file=archive("saved.tgz",member("package/index.d.ts","export interface Saved { id: number }"));
  t.mock.method(globalThis,"fetch",async url=> String(url)===file.dist.tarball
    ? new Response(file.body)
    : Response.json({name:"@example/saved",version:"1.0.0",types:"index.d.ts",dist:file.dist}));
  const model=await extract("npm:@example/saved@1.0.0");
  assert.deepEqual(await extract("@example/saved@1.0.0"), model);
  await assert.rejects(extract("cargo:demo@1.0.0"), /Invalid/);
  assert.equal(model.format_version,1);
  assert.equal(model.packages[0].id.name,"@example/saved");
  assert.ok(model.packages[0].symbols.some(s=>s.name==="Saved"));
  await assert.rejects(extract("npm:../bad"),/Invalid/);
  await assert.rejects(extract("npm:@example/saved@1.0.0","./missing"),/unavailable/);
});

test("npm extraction keeps overloads and linked signatures across sequential imports", async t => {
  const { extract } = await import("@graindoc/npm");
  const source = `
    export interface Result { value: number }
    export declare class Client {
      find(id: string): Result;
      find(id: number): Result;
    }
  `;
  const file = archive("overloads.tgz", member("package/index.d.ts", source));
  t.mock.method(globalThis, "fetch", async url => {
    if (String(url) === file.dist.tarball) return new Response(file.body);
    const name = new URL(url).pathname.split("/")[1];
    return Response.json({ name, version: "1.0.0", types: "index.d.ts", dist: file.dist });
  });
  for (const name of ["first-client", "second-client"]) {
    const [pkg] = (await extract("npm:" + name + "@1.0.0")).packages;
    assert(!pkg.extensions["grain.npm"].simplified);
    const result = pkg.symbols.find(s => s.name === "Result");
    const methods = pkg.symbols.filter(s => s.name === "find");
    assert.equal(methods.length, 2);
    for (const method of methods) {
      const link = method.signature.excerpt_references.find(r => r.reference.target === result.id);
      assert.equal(Buffer.from(method.signature.text).subarray(...link.span).toString(), "Result");
    }
  }
});

test("browser store imports explicitly and pins existing readers through a retry", async t => {
  await import("fake-indexeddb/auto");
  const { default: init } = await import("sql.js");
  const { sqlite } = await import("@graindoc/client/browser");
  const { createNpmStore, sameNpmSource } = await import("@graindoc/npm/store");
  const SQL = await init();
  const source = { id };
  const point = conditions => ({ id, entryPoint: { path: ".", conditions } });
  assert.ok(sameNpmSource(point(["node", "import"]), point(["import", "node"])));
  assert.ok(!sameNpmSource(point([]), point(undefined)));
  assert.ok(!sameNpmSource(source, point(undefined)));
  assert.ok(!sameNpmSource(source, { id: { ...id, version: "2.0.0" } }));
  let starts = 0;
  const store = createNpmStore({ name: "docs", loadSQL: async () => {
    if (++starts === 1) throw Error("startup");
    return SQL;
  } });
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw Error("offline"); });
  await assert.rejects(store.find(source), /startup/);
  assert.equal(await store.find(source), undefined);
  await assert.rejects(store.import({ id: { ...id, version: "latest" } }), /exact/);
  assert.equal(fetch.mock.callCount(), 0);

  // A prior installation saved a fallback model in the legacy file layout.
  const file = await sqlite('docs:basic:["npm","@example/lib","1.2.3",null,null]', SQL);
  const symbol = { id: "old", name: "Old", kind: "class", path: ["Old"], visibility: "public",
    release: "public", signature: { text: "class Old" }, documentation: { summary: "", markdown: "" } };
  const entry = { path: "./v10", conditions: ["import"] };
  const exports = [{ path: ["Old"], target: { target: "old" }, entry_point: entry }];
  await file.save({ format_version: 1, packages: [{ id, language: "typescript", symbols: [symbol], exports }] });
  await file.close();
  // An explicit empty condition list must not match a saved import-only entry.
  const explicit = { id, entryPoint: { path: "./v10", conditions: [] } };
  const sibling = await sqlite('docs:["npm","@example/lib","1.2.3","./v10",[]]', SQL);
  await sibling.save({ format_version: 1, packages: [{ id, language: "typescript", symbols: [symbol], exports }] });
  await sibling.close();
  const exact = await store.find(explicit);
  assert.deepEqual(exact.entryPoint, explicit.entryPoint);
  assert.deepEqual(await store.read(exact, r => r.findExports(["Old"])), []);
  assert.equal((await store.read(exact, r => r.getPackageIndex(), { allEntries: true })).exports.length, 1);
  const old = structuredClone(await store.import(source));
  assert.equal(old.simplified, true);
  assert.deepEqual(old.entryPoint, entry);
  assert.equal(await store.find(point([])), undefined);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(store.import(source, { retry: true }), /offline|download|fetch/i);
  assert.deepEqual(await store.find(source), old);

  const tar = archive("lib.tgz", member("package/index.d.ts", "export interface Updated { name: string }"));
  fetch.mock.mockImplementation(async url => String(url) === tar.dist.tarball
    ? new Response(tar.body)
    : Response.json({ ...id, types: "index.d.ts", dist: tar.dist }));
  const other = createNpmStore({ name: "docs", loadSQL: async () => SQL });
  const current = await other.import(source, { retry: true });
  assert.equal(current.simplified, false);
  const calls = fetch.mock.callCount();
  fetch.mock.mockImplementation(async () => { throw Error("offline"); });
  assert.deepEqual(await store.import(source, { retry: true }), current);
  assert.equal((await store.read(old, r => r.getDeclaration("old"))).name, "Old");
  assert.equal(await store.read(current, r => r.getDeclaration("old")), undefined);
  assert.equal((await store.read(current, r => r.findExports(["Updated"]))).length, 1);
  assert.deepEqual(await store.find(explicit), exact);
  assert.equal(starts, 2);
  assert.equal(fetch.mock.callCount(), calls);
});

test("the store selects native SQLite in Node and expands an offline release", async t => {
  const { mkdtempSync, readdirSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { createNpmStore, storedTypeView } = await import("@graindoc/npm/store");
  const { packageReader } = await import("@graindoc/client/helpers");
  const { sqlite } = await import("@graindoc/client/sqlite");
  const name = mkdtempSync(join(tmpdir(), "npm-store-"));
  t.after(() => rmSync(name, { recursive: true, force: true }));
  const id = npmAddress("@example/native", "1.0.0");
  const store = createNpmStore({ name });
  const tar = archive("native.tgz", member("package/index.d.ts",
    "export type Id = string | number; export type Names = Record<'name', Id>;"));
  const fetch = t.mock.method(globalThis, "fetch", async url => String(url) === tar.dist.tarball
    ? new Response(tar.body)
    : Response.json({ ...id, types: "index.d.ts", dist: tar.dist }));
  assert.equal(await store.find({ id }), undefined);
  assert.deepEqual(readdirSync(name), []);
  assert.equal(fetch.mock.callCount(), 0);
  const saved = await store.import({ id });
  assert.equal(saved.simplified, false);
  const calls = fetch.mock.callCount();
  fetch.mock.mockImplementation(async () => { throw Error("offline"); });
  const reopened = createNpmStore({ name });
  assert.deepEqual(await reopened.find({ id }), saved);
  const [binding] = await reopened.read(saved, reader => reader.findExports(["Names"]));
  const key = binding.declarations[0].id;
  const view = await reopened.typeView(saved, key, { depth: 2 });
  assert.match(view.text, /string \| number/);
  assert.equal(fetch.mock.callCount(), calls);
  const [file] = readdirSync(name);
  assert.match(file, /^[a-f0-9]{64}\.sqlite$/);
  const connection = new DatabaseSync(join(name, file));
  t.after(() => connection.close());
  const db = await sqlite(connection);
  assert.deepEqual(await storedTypeView(packageReader(db, id), key, { depth: 2 }), view);
  db.close();
  assert.equal(connection.prepare("SELECT 1 AS n").get().n, 1);
});

test("retries drain the previous worker and shutdown owns all outstanding reads", async () => {
  const workers = [];
  const pool = createNpmWorker(() => {
    const worker = {
      postMessage(job) { this.job = job; },
      reply(value) { this.onmessage({ data: { key: this.job.key, value } }); },
      terminate() { this.stopped = true; },
    };
    workers.push(worker);
    return worker;
  });
  const store = pool.store({});
  assert.equal(workers.length, 0);
  const first = store.navigation("demo");
  const retry = store.retryImport("demo");
  workers[1].reply("new");
  workers[0].reply("old");
  assert.equal(await first, "old");
  assert.equal(await retry, "new");
  assert.equal(workers[0].stopped, true);
  const pending = store.navigation("demo");
  const next = store.retryImport("demo");
  pool.stop();
  await Promise.all([pending, next].map(p => assert.rejects(p, /stopped/)));
  assert.ok(workers.every(worker => worker.stopped));
});

test("browser close drains accepted writes and immediately seals the queue", async () => {
  await import("fake-indexeddb/auto");
  const { default: init } = await import("sql.js");
  const { sqlite } = await import("@graindoc/client/browser");
  const SQL = await init();
  const file = await sqlite("close-test", SQL);
  const model = { format_version: 1, packages: [{ id, language: "typescript", symbols: [], exports: [] }] };
  const saving = file.save(model);
  const closing = file.close();
  assert.equal(file.close(), closing);
  await assert.rejects(file.save(model), /closed/);
  await Promise.all([saving, closing]);
  assert.equal(file.close(), closing);
  const reopened = await sqlite("close-test", SQL);
  try {
    assert.equal((await reopened.all(reopened.package("@example/lib@1.2.3").select({ id: true }))).length, 1);
  } finally {
    await reopened.close();
  }
});
