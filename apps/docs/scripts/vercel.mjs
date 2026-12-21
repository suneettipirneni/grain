import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createGrainSource } from "@graindoc/fumadocs";
import config from "../vercel.static.json" with { type: "json" };

// Both package and symbol URLs include a digest of the full coordinate.
// Reuse the adapter's routing logic for the original pre-release scope.
const json = readFileSync(".grain/sdk.json", "utf8");
const pages = (text) =>
  createGrainSource(JSON.parse(text)).files.filter(
    (file) => file.type === "page" && file.slugs.length > 1,
  );
const current = pages(json);
// Keep the package coordinates from before the scope migration. Digest-based
// links depend on both the package name and version.
const oldVersions = {
  cli: "0.5.1", client: "0.2.0", crawler: "0.3.0", fumadocs: "0.1.3",
  model: "0.2.0", react: "0.4.0", server: "0.2.0",
};
const snapshot = JSON.parse(json);
const titles = new Map();

for (const pkg of snapshot.packages) {
  const version = oldVersions[pkg.id.name.split("/")[1]];
  if (!version) continue;
  const currentId = pkg.id.name + "@" + pkg.id.version;
  const oldId = pkg.id.name + "@" + version;
  titles.set(oldId, currentId);
  pkg.id.version = version;
}
// Symbol IDs and links also encode the package version.
let legacy = JSON.stringify(snapshot);
for (const [oldId, currentId] of titles) {
  legacy = legacy.replaceAll(currentId + "#", oldId + "#");
}
for (const scope of ["@grain/", "@graindocs/"]) {
  const previous = pages(legacy.replaceAll("@graindoc/", scope));
  assert.equal(current.length, previous.length);
  for (const [i, page] of previous.entries()) {
    const target = current[i];
    // The browser package first shipped under the current scope.
    if (target.slugs[1].startsWith("npm-graindoc-wasm-")) continue;
    const title = page.data.title.replaceAll(scope, "@graindoc/");
    assert.equal(titles.get(title) ?? title, target.data.title);
    config.redirects.push({
      source: "/" + page.slugs.join("/"),
      destination: "/" + target.slugs.join("/"),
      permanent: false,
    });
  }
}
writeFileSync("out/vercel.json", JSON.stringify(config));
