import assert from "node:assert/strict";
import { createFragmentCrawler } from "@graindocs/crawler";
import { parsePackageMeta } from "@graindocs/model";
import { validateOverviewIndex } from "../../server/src/publish-validation.mjs";

export async function checkOverviewIndexes(env) {
  const id = { ecosystem: "test", name: "overview", version: "1" };
  const declaration = (name, extra = {}) => ({
    id: name, name, path: [name], kind: "class", visibility: "public", release: "public",
    signature: { text: name }, documentation: { markdown: "", summary: "" }, ...extra,
  });
  const root = declaration("Root", { documentation: { markdown: "x".repeat(270 * 1024), summary: "" } });
  const members = Array.from({ length: 200 }, (_, index) => declaration(`member${index}`, {
    parent: "Root", kind: "method", path: ["Root", `member${index}`],
  }));
  const hidden = declaration("Hidden", { hidden: true });
  const nested = declaration("Nested");
  const exports = [
    { path: ["Only", "hidden"], entry_point: { path: "./nested" }, target: { target: hidden.id } },
    { path: ["Other", "hidden"], entry_point: { path: "./conditions", conditions: ["import"] }, target: { target: hidden.id } },
    ...members.map(symbol => ({ path: symbol.path, target: { target: symbol.id } })),
    { path: ["Only", "visible"], entry_point: { path: "./nested" }, target: { target: nested.id } },
    { path: ["Root"], target: { target: root.id } },
    { path: ["Other", "visible"], entry_point: { path: "./conditions", conditions: ["import"] }, release: "beta", target: { target: nested.id } },
  ];
  env.write("overview.json", { format_version: 1, packages: [{ id, language: "custom", exports, symbols: [root, ...members, hidden, nested] }] });
  env.run(["fragment", env.path("overview.json"), "-o", env.path("overview")]);
  const manifest = env.json("overview/manifest.json");
  const [entry] = manifest.packages;
  assert.ok(entry.overview);
  const loads = [];
  const crawler = createFragmentCrawler(manifest, path => {
    loads.push(path);
    return env.read(`overview/${path}`);
  });
  const view = await crawler.openOverview(id);
  assert.equal(view.scoped, true);
  assert.deepEqual(loads, [entry.overview]);
  const canonical = await crawler.openPackage(id);
  for (const minimumRelease of ["internal", "alpha", "beta", "public"]) {
    const points = canonical.entryPoints({ minimumRelease });
    assert.deepEqual(view.package.entryPoints({ minimumRelease }), points);
    for (const entryPoint of points) {
      const options = { entryPoint, minimumRelease, maxDepth: 1 };
      const ids = pkg => [...pkg.walk(options)].map(entry => [entry.export, entry.symbol?.id, entry.release]);
      assert.deepEqual(ids(view.package), ids(canonical));
    }
  }
  validateOverviewIndex(canonical.meta, view.package.meta);
  const broken = { ...view.package.meta, exports: [] };
  assert.throws(() => validateOverviewIndex(canonical.meta, broken), /Overview index disagrees/);
  const meta = parsePackageMeta(env.read(`overview/${entry.overview}`));
  assert.ok(meta.symbols.length < 10);
  assert.ok(loads.every(path => path.startsWith("packages/")));
}
