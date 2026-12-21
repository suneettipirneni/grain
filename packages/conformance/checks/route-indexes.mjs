import assert from "node:assert/strict";
import { createFragmentCrawler } from "@graindocs/crawler";
import { parsePackageMeta } from "@graindocs/model";

export async function checkRouteIndexes(env) {
  const id = { ecosystem: "test", name: "route-closure", version: "1" };
  const declaration = (name, extra = {}) => ({
    id: name, name, path: [name], kind: "class", visibility: "public", release: "public",
    signature: { text: name }, documentation: { markdown: "", summary: "" }, ...extra,
  });
  const member = declaration("member", { parent: "Large", path: ["Large", "member"], kind: "method" });
  const symbols = [
    declaration("Large", {
      documentation: { markdown: "a".repeat(270 * 1024), summary: "", links: [{ label: "Docs", reference: { target: "Docs" } }] },
      signature: { text: "Large", references: [{ target: "Type" }] },
      inherited_members: [{ target: { target: "base" } }],
      events: [{ name: "change", target: { target: "Event" } }],
      extensions: { custom: { target: "Extension" } },
    }),
    member,
    declaration("base", { parent: "Base", path: ["Base", "base"], kind: "method" }),
    ...["Base", "Type", "Docs", "Event", "Extension"].map(name => declaration(name)),
    ...Array.from({ length: 200 }, (_, index) => declaration(`Unrelated${index}`)),
  ];
  // Give this unrelated declaration its own chunk so edits cannot affect a shared pool.
  symbols.find(symbol => symbol.id === "Unrelated0").documentation.markdown = "x".repeat(13 * 1024);
  const exports = symbols.filter(symbol => !symbol.parent).map(symbol => ({ path: symbol.path, target: { target: symbol.id } }));
  exports.unshift({ path: ["Alias"], entry_point: { path: "./extra", conditions: ["import"] }, target: { target: "Large" } });
  const model = { format_version: 1, packages: [{ id, language: "custom", symbols, exports,
    diagnostics: [{ severity: "warning", code: "fixture", message: "Package diagnostics" }],
  }] };
  env.write("route-indexes.json", model);
  env.run(["fragment", env.path("route-indexes.json"), "-o", env.path("route-indexes")]);
  const manifest = env.json("route-indexes/manifest.json");
  const [entry] = manifest.packages;
  assert.ok(entry.routes['["large"]']);
  assert.ok(entry.routes['["alias"]']);
  const requests = [];
  const load = path => { requests.push(path); return env.read(`route-indexes/${path}`); };
  const crawler = createFragmentCrawler(manifest, load);
  const view = await crawler.openRoute(id, ["LARGE"]);
  assert.equal(view.scoped, true);
  const scoped = view.package;
  const full = parsePackageMeta(env.read(`route-indexes/${entry.index ?? entry.meta}`));
  for (const symbol of symbols.slice(0, 8)) {
    const original = full.symbols.find(row => row.id === symbol.id);
    const summary = scoped.summary(symbol.id);
    assert.deepEqual({ ...summary, chunk: original.chunk }, original);
    assert.equal(scoped.meta.chunks[summary.chunk], full.chunks[original.chunk]);
  }
  assert.equal(scoped.summary("Unrelated0"), undefined);
  assert.deepEqual(scoped.meta.diagnostics, []);
  assert.equal(scoped.exportsOf("Large").length, 2);
  assert.deepEqual(await scoped.symbol("member"), member);
  assert.ok(!requests.includes(entry.index ?? entry.meta));
  const canonical = await crawler.openPackage(id);
  assert.ok(canonical.summary("Unrelated0"));
  assert.equal(canonical.meta.diagnostics.length, 1);
  assert.deepEqual(await canonical.symbol("member"), member);
  assert.equal(requests.filter(path => path === scoped.meta.chunks[scoped.summary("member").chunk]).length, 1);
  const missing = await crawler.openRoute(id, ["Unrelated0"]);
  assert.equal(missing.scoped, false);
  assert.equal(missing.package, canonical);

  symbols.find(symbol => symbol.id === "Unrelated0").documentation.summary = "Edited";
  env.write("route-indexes-edited.json", model);
  env.run(["fragment", env.path("route-indexes-edited.json"), "-o", env.path("route-indexes-edited")]);
  const [edited] = env.json("route-indexes-edited/manifest.json").packages;
  assert.notEqual(edited.index ?? edited.meta, entry.index ?? entry.meta);
  assert.equal(edited.routes['["large"]'], entry.routes['["large"]']);

  // All aliases with the same normalized path must participate in the
  // decision, even when one cannot supply prefetch hints of its own.
  exports.push({ path: ["aLIAS"], target: { path: ["Missing"] } });
  exports.push({ path: ['Ä"Z', "A\nB"], target: { target: "Large" } });
  env.write("route-collision.json", model);
  env.run(["fragment", env.path("route-collision.json"), "-o", env.path("route-collision")]);
  const [collision] = env.json("route-collision/manifest.json").packages;
  assert.ok(collision.prefetch.routes['["alias"]']);
  assert.equal(collision.routes['["alias"]'], undefined);
  assert.ok(collision.routes[JSON.stringify(['Ä"z', "a\nb"])]);
}
