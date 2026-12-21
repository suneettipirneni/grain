import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createDiscordDocsClient } from "./site-client.mjs";

const { positionals: [directory, pkg, version, baseline], values } = parseArgs({
  allowPositionals: true,
  options: { minimum: { type: "string", default: "100" } },
});
const minimum = Number(values.minimum);
if (!directory || !pkg || !version || !baseline || !(minimum >= 0 && minimum <= 100)) {
  throw new Error("Usage: node check-parity.mjs <fragments> <package-slug> <version> <sitemap.json> [--minimum 100]");
}

const expected = JSON.parse(await readFile(baseline, "utf8"));
const requested = [];
const api = createDiscordDocsClient("https://grain.invalid/", {
  async fetch(url) {
    const key = url.pathname.slice(1);
    requested.push(key);
    try {
      return new Response(await readFile(join(directory, key)));
    } catch (error) {
      if (error.code === "ENOENT") return new Response(null, { status: 404 });
      throw error;
    }
  },
});
const actual = await api.read(pkg, `${version}.sitemap.api.json`);
const route = item => item.href.split("/").map(segment => decodeURIComponent(segment)).join("/");
const want = new Set(expected.map(route));
if (!want.size || !actual) throw new Error("Expected the upstream and Graindoc package sitemaps");
const entries = new Map(actual.map(item => [route(item), item]));
const missing = [...want].filter(href => !entries.has(href));
const extra = [...entries.keys()].filter(href => !want.has(href));
const matched = want.size - missing.length;
const percent = 100 * matched / want.size;
const navigation = {
  indexes: requested.filter(key => key.startsWith("packages/")).length,
  chunks: requested.filter(key => key.startsWith("chunks/")).length,
};
const brokenPages = [];
let linkedSignatures = 0;
let signatureLinks = 0;
for (const [href, item] of entries) {
  const file = `${version}.${item.name}.${item.kind}.api.json`.toLowerCase();
  const page = await api.read(pkg, file);
  if (page?.displayName !== item.name || page?.kind !== item.kind) brokenPages.push(href);
  for (const signature of page?.overloads ?? [page]) {
    if (!signature?.sourceExcerptLinks?.length) continue;
    linkedSignatures++;
    signatureLinks += signature.sourceExcerptLinks.length;
  }
}
console.log(JSON.stringify({
  matched, expected: want.size, emitted: entries.size, percent,
  navigation, linkedSignatures, signatureLinks, missing, extra, brokenPages,
}, null, 2));
if (percent < minimum || brokenPages.length || navigation.chunks) process.exitCode = 1;
