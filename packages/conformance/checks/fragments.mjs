import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createFragmentCrawler } from "@graindoc/crawler";
import { parseFragmentManifest, parsePackageMeta, parseSymbolChunk } from "@graindoc/model";
import { createDiscordDocsClient } from "../../../examples/discordjs/site-client.mjs";
import { checkRouteIndexes } from "./route-indexes.mjs";
import { checkOverviewIndexes } from "./overview-indexes.mjs";

function consumerCheck(env, file, name) {
  const result = spawnSync(process.execPath, ["--test", "--test-reporter=tap", "--test-name-pattern", name, file], {
    cwd: env.root, encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.ok(result.stdout.includes(`ok 1 - ${name}`), result.stdout);
}

export const checks = {
  "aql-language": env => consumerCheck(env, "packages/aql/test/language.test.mjs",
    "the standalone AQL language builds plans without importing an engine"),
  "aql-join": env => consumerCheck(env, "packages/crawler/test/sqlite.test.mjs",
    "join projected rows across SQLite and packs by path and overload"),
  "aql-select-collection": env => consumerCheck(env, "packages/crawler/test/query.test.mjs",
    "select accepts collections and preserves query filters, limits and projections"),
  "aql-select-type": env => consumerCheck(env, "packages/crawler/test/sqlite.test.mjs",
    "type selectors retain package identity across SQLite and local indexes"),
  "aql-native-sql": env => consumerCheck(env, "packages/crawler/test/sqlite.test.mjs",
    "native SQL matches JS filters, ordering, limits and projections"),
  "aql-sqlite": env => consumerCheck(env, "packages/crawler/test/sqlite.test.mjs",
    "select packages before reading symbols across SQLite and pack sources"),
  "aql-query": env => consumerCheck(env, "packages/crawler/test/query.test.mjs",
    "one plan runs against local and remote storage, projecting surviving rows only"),
  "route-fragment-indexes": checkRouteIndexes,
  "overview-fragment-indexes": checkOverviewIndexes,
  async "fragmented-reexports"(env) {
    const app = { ecosystem: "npm", name: "doc-app", version: "1.0.0" };
    const dependency = { ecosystem: "npm", name: "doc-dependency", version: "2.0.0" };
    const point = { path: "./v10" };
    const member = (id, name, kind, text, rest = {}) => ({
      id, name, kind, path: [name], visibility: "public", release: "public",
      documentation: { markdown: "", summary: "" }, signature: { text }, ...rest,
    });
    const change = member("change", "Change$Event", "interface", "interface Change$Event");
    const result = member("result", "Result", "interface", "interface Result");
    const text = "function factory(entrée: Change$Event): Result";
    const first = member("factory-1", "factory", "function", text, {
      overload: 1,
      signature: { text, excerpt_references: [change, result].map(symbol => {
        const start = Buffer.byteLength(text.slice(0, text.indexOf(symbol.name)));
        return { spelling: symbol.name, span: [start, start + Buffer.byteLength(symbol.name)], reference: { target: symbol.id } };
      }) },
    });
    const second = member("factory-2", "factory", "function", "function factory(input: number): number", { overload: 2 });
    const exp = symbol => ({ entry_point: point, path: symbol.path, target: { target: symbol.id } });
    const reexport = (name, original) => ({
      path: [name], target: { package: dependency, entry_point: point, path: [original] },
    });
    env.write("reexports.api.json", { format_version: 1, packages: [
      { id: app, language: "typescript", symbols: [], exports: [
        reexport("Make", "factory"), reexport("Change$Event", "Change$Event"),
        reexport("Missing", "Missing"),
      ] },
      { id: dependency, language: "typescript", symbols: [first, second, change, result], exports: [exp(first), exp(second), exp(change), exp(result)] },
      { id: { ...dependency, version: "3.0.0" }, language: "typescript", symbols: [], exports: [] },
    ] });
    env.run(["fragment", env.path("reexports.api.json"), "-o", env.path("reexports")]);
    const loads = [];
    const site = createDiscordDocsClient("https://grain.test/", {
      async fetch(url) {
        const path = url.pathname.slice(1);
        loads.push(path);
        return new Response(env.read(`reexports/${path}`));
      },
    });
    const sitemap = await site.read("doc-app", "1.0.0.sitemap.api.json");
    assert.deepEqual(new Set(sitemap.map(item => item.href)), new Set(["Make:Function", "Change%24Event:Interface"]));
    assert.equal(loads.length, 3);
    assert.ok(loads.slice(1).every(path => path.startsWith("packages/")));
    const page = await site.read("doc-app", "1.0.0.make.function.api.json");
    assert.equal(page.displayName, "Make");
    assert.deepEqual(page.overloads.map(item => item.sourceExcerpt), [first.signature.text, second.signature.text]);
    assert.deepEqual(page.sourceExcerptLinks.map(({ start, end, href }) => [text.slice(start, end), href]), [
      ["Change$Event", "/docs/packages/doc-app/1.0.0/Change%24Event:Interface"],
      ["Result", "/docs/packages/doc-dependency/2.0.0/v10/Result:Interface"],
    ]);
    assert.ok(loads.slice(3).every(path => path.startsWith("chunks/")) && loads.length > 3);

    const prepared = spawnSync(process.execPath, ["examples/discordjs/prepare.mjs", env.path("reexports"), env.path("prepared")], {
      cwd: env.root, encoding: "utf8",
    });
    assert.equal(prepared.status, 0, prepared.stderr);
    assert.deepEqual(env.json("prepared/doc-app/1.0.0.make.function.api.json"), JSON.parse(JSON.stringify(page)));
    assert.deepEqual(env.json("prepared/doc-app/1.0.0.sitemap.api.json"), sitemap);
    assert.deepEqual(env.json("prepared/doc-dependency/versions.api.json"), [{ version: "3.0.0" }, { version: "2.0.0" }]);
    assert.throws(() => env.read("prepared/doc-app/1.0.0.missing.function.api.json"), { code: "ENOENT" });
  },
  "cloudflare-worker-hosting": env => consumerCheck(env, "packages/server/test/hosting.test.mjs",
    "a Cloudflare Worker streams R2 artifacts to the standard client"),
  "cloudflare-edge-cache": env => consumerCheck(env, "packages/server/test/cloudflare-cache.test.mjs",
    "the Cloudflare edge cache reuses immutable fragments and reads the current manifest"),
  "incremental-api-publishing": env => consumerCheck(env, "packages/server/test/publish.test.mjs",
    "Worker publishing reuses unchanged files, rejects stale updates, and preserves the published manifest"),
  async "fragmented-package-navigation"(env) {
    const original = env.combined();
    env.run(["fragment", env.path("combined.json"), "-o", env.path("fragmented")]);
    env.run(["fragment", env.path("combined.json"), "-o", env.path("fragmented-again")]);
    const manifest = env.read("fragmented/manifest.json");
    assert.equal(manifest, env.read("fragmented-again/manifest.json"));
    assert.throws(() => parseFragmentManifest({
      ...JSON.parse(manifest), packages: [{ id: original.packages[0].id, meta: "../outside.json" }],
    }), /package table/);
    const loads = [];
    const crawler = createFragmentCrawler(manifest, async path => {
      loads.push(path);
      return env.read(`fragmented/${path}`);
    });
    const [first, second] = [...crawler.packages()];
    const [pkg, samePackage] = await Promise.all([crawler.openPackage(first.id), crawler.openPackage(first.id)]);
    assert.equal(pkg, samePackage);
    const firstIndex = first.index ?? first.meta;
    assert.deepEqual(loads, [firstIndex]);
    assert.ok(pkg.entryPoints().length > 0);
    assert.ok(pkg.children().length > 0);
    assert.deepEqual(loads, [firstIndex]);
    const summary = pkg.meta.symbols[0];
    const expected = original.packages.find(pkg => pkg.id.name === first.id.name).symbols.find(symbol => symbol.id === summary.id);
    const [symbol, sameSymbol] = await Promise.all([pkg.symbol(summary.id), pkg.symbol(summary.id)]);
    assert.equal(symbol, sameSymbol);
    assert.deepEqual(symbol, expected);
    assert.deepEqual(loads, [firstIndex, pkg.meta.chunks[summary.chunk]]);
    await crawler.openPackage(second.id);
    assert.equal(loads.at(-1), second.index ?? second.meta);
  },
  async "compact-fragment-index"(env) {
    env.combined();
    env.run(["fragment", env.path("combined.json"), "-o", env.path("compact")]);
    const manifest = env.json("compact/manifest.json");
    const entries = manifest.packages.filter(entry => entry.index);
    assert.ok(entries.length);
    for (const entry of entries) {
      const plain = env.read(`compact/${entry.meta}`);
      const compact = env.read(`compact/${entry.index}`);
      assert.ok(Buffer.byteLength(compact) < Buffer.byteLength(plain));
      assert.deepEqual(parsePackageMeta(compact), parsePackageMeta(plain));
      const changed = JSON.parse(compact);
      const row = changed.symbols[0];
      const chunk = row[7];
      row[7] = changed.chunks.length;
      assert.throws(() => parsePackageMeta(changed), /Invalid compact Grain symbol/);
      row[7] = chunk;
      row[3] = [changed.strings.length];
      assert.throws(() => parsePackageMeta(changed), /Invalid compact Grain symbol/);
      const legacyManifest = { ...manifest, packages: [{ id: entry.id, meta: entry.meta }] };
      const opts = { minimumRelease: "internal" };
      const load = path => env.read(`compact/${path}`);
      const legacy = await createFragmentCrawler(legacyManifest, load).openPackage(entry.id);
      const preferred = await createFragmentCrawler(manifest, load).openPackage(entry.id);
      assert.deepEqual(preferred.children([], opts), legacy.children([], opts));
      for (const point of preferred.entryPoints(opts)) {
        const route = { ...opts, entryPoint: point };
        assert.deepEqual([...preferred.walk(route)], [...legacy.walk(route)]);
      }
    }
  },
  async "declaration-aware-chunks"(env) {
    const id = { ecosystem: "npm", name: "family-docs", version: "1.0.0" };
    const declaration = (name, text, parent) => ({
      id: parent ? `${parent}/${name}` : name,
      name, kind: parent ? "method" : "class", parent,
      path: parent ? [parent, name] : [name],
      visibility: "public", release: "public",
      signature: { text: name }, documentation: { markdown: text, summary: "" },
    });
    const first = declaration("First", "a".repeat(13 * 1024));
    const member = declaration("read", "A documented method.", first.id);
    const second = declaration("Second", "b".repeat(13 * 1024));
    const oversized = declaration("Large", "c".repeat(270 * 1024));
    const next = declaration("remaining", "", oversized.id);
    const small = declaration("Small", "");
    const tiny = declaration("Tiny", "");
    const symbols = [second, member, oversized, next, small, first, tiny];
    const write = (path, symbols) => env.write(path, { format_version: 1, packages: [{
      id, language: "typescript", symbols, exports: [{ path: oversized.path, target: { target: oversized.id } }],
    }] });
    write("families.json", symbols);
    env.run(["fragment", env.path("families.json"), "-o", env.path("families")]);
    const [entry] = env.json("families/manifest.json").packages;
    const load = path => env.read(`families/${path}`);
    const meta = parsePackageMeta(load(entry.index ?? entry.meta));
    const chunk = (meta, symbol) => meta.chunks[meta.symbols.find(row => row.id === symbol.id).chunk];
    assert.equal(chunk(meta, first), chunk(meta, member));
    assert.notEqual(chunk(meta, first), chunk(meta, second));
    assert.deepEqual(parseSymbolChunk(load(chunk(meta, oversized))), [JSON.parse(JSON.stringify(oversized))]);
    assert.notEqual(chunk(meta, oversized), chunk(meta, next));
    assert.equal(chunk(meta, small), chunk(meta, tiny));
    const requests = [];
    const crawler = createFragmentCrawler(env.read("families/manifest.json"), async path => {
      requests.push(path);
      return load(path);
    });
    const pkg = await crawler.openPackage(id);
    assert.deepEqual(await Promise.all([pkg.symbol(first.id), pkg.symbol(member.id)]), [
      JSON.parse(JSON.stringify(first)), member,
    ]);
    assert.deepEqual(requests, [entry.index ?? entry.meta, chunk(meta, first)]);

    requests.length = 0;
    await crawler.prefetch(id, ["large"]);
    assert.deepEqual(requests, [chunk(meta, oversized), chunk(meta, next)]);
    assert.deepEqual(await pkg.symbol(next.id), next);
    assert.deepEqual(requests, [chunk(meta, oversized), chunk(meta, next)]);

    write("families-edited.json", [declaration("add", "", first.id), ...symbols.slice().reverse()]);
    env.run(["fragment", env.path("families-edited.json"), "-o", env.path("families-edited")]);
    const [edited] = env.json("families-edited/manifest.json").packages;
    const newMeta = parsePackageMeta(env.read(`families-edited/${edited.index ?? edited.meta}`));
    assert.notEqual(chunk(newMeta, first), chunk(meta, first));
    assert.deepEqual(newMeta.chunks.filter(path => !meta.chunks.includes(path)), [chunk(newMeta, first)]);
  },
};
