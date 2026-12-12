import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createGrainSource } from "@graindocs/fumadocs";
import config from "../vercel.static.json" with { type: "json" };

// Both package and symbol URLs include a digest of the full coordinate.
// Reuse the adapter's routing logic for the original pre-release scope.
const json = readFileSync(".grain/sdk.json", "utf8");
const pages = (text) =>
  createGrainSource(JSON.parse(text)).files.filter(
    (file) => file.type === "page" && file.slugs.length > 1,
  );
const current = pages(json);
const previous = pages(json.replaceAll("@graindocs/", "@grain/"));
assert.equal(current.length, previous.length);
for (const [i, page] of previous.entries()) {
  const target = current[i];
  assert.equal(
    page.data.title.replaceAll("@grain/", "@graindocs/"),
    target.data.title,
  );
  config.redirects.push({
    source: "/" + page.slugs.join("/"),
    destination: "/" + target.slugs.join("/"),
    permanent: false,
  });
}
writeFileSync("out/vercel.json", JSON.stringify(config));
