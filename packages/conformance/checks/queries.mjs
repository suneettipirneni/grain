import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createDiscordDocsClient } from "../../../examples/discordjs/site-client.mjs";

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
    "join projected rows across SQLite and models by path and overload"),
  "aql-select-collection": env => consumerCheck(env, "packages/crawler/test/query.test.mjs",
    "select accepts collections and preserves query filters, limits and projections"),
  "aql-select-type": env => consumerCheck(env, "packages/crawler/test/sqlite.test.mjs",
    "type selectors retain package identity across SQLite and local indexes"),
  "aql-native-sql": env => consumerCheck(env, "packages/crawler/test/sqlite.test.mjs",
    "native SQL matches JS filters, ordering, limits and projections"),
  "aql-sqlite": env => consumerCheck(env, "packages/crawler/test/sqlite.test.mjs",
    "select packages before reading symbols across SQLite and model sources"),
  "aql-query": env => consumerCheck(env, "packages/crawler/test/query.test.mjs",
    "one plan runs against local and remote storage, projecting surviving rows only"),
  async "model-reexports"(env) {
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
    mkdirSync(env.path("reexports"));
    env.write("reexports/model.json", { format_version: 1, packages: [
      { id: app, language: "typescript", symbols: [], exports: [
        reexport("Make", "factory"), reexport("Change$Event", "Change$Event"),
        reexport("Missing", "Missing"),
      ] },
      { id: dependency, language: "typescript", symbols: [first, second, change, result], exports: [exp(first), exp(second), exp(change), exp(result)] },
      { id: { ...dependency, version: "3.0.0" }, language: "typescript", symbols: [], exports: [] },
    ] });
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
    assert.equal(loads.length, 1);
    const page = await site.read("doc-app", "1.0.0.make.function.api.json");
    assert.equal(page.displayName, "Make");
    assert.deepEqual(page.overloads.map(item => item.sourceExcerpt), [first.signature.text, second.signature.text]);
    assert.deepEqual(page.sourceExcerptLinks.map(({ start, end, href }) => [text.slice(start, end), href]), [
      ["Change$Event", "/docs/packages/doc-app/1.0.0/Change%24Event:Interface"],
      ["Result", "/docs/packages/doc-dependency/2.0.0/v10/Result:Interface"],
    ]);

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
  "model-publishing": env => consumerCheck(env, "packages/server/test/publish.test.mjs",
    "Worker publishing validates models and atomically rejects stale updates"),
  "aql-article": env => consumerCheck(env, "packages/client/test/helpers.test.mjs",
    "article reads project members and agree with local navigation"),
  "aql-session-retry": env => consumerCheck(env, "packages/client/test/database.test.mjs",
    "session retry isolates stale completions after clear"),
};
