export { parseExcerpt, resolveExcerptReferences } from "./excerpt.mjs";
import { apiExport, diagnostic, packageId, symbol, symbolSummary } from "./validate.mjs";

export { createSymbolLinkResolver, safeSymbolLink } from "./symbol-links.mjs";
export const formatVersion = 1;

export function documentationExamples(documentation) {
  const examples = [];
  function visit(nodes) {
    for (const node of nodes ?? []) {
      if (node.kind === "code-block") {
        const language = node.attributes?.language;
        const code = (node.text ?? "") + (node.children ?? []).map(run => run.text ?? "").join("");
        examples.push(typeof language === "string" && language ? { language, code } : { code });
      } else visit(node.children);
    }
  }
  visit(documentation.content);
  return examples;
}

export function packageCoordinate({ ecosystem, name, version }) {
  return `${ecosystem}:${name}@${version}`;
}

export function parseApiModel(input) {
  const model = typeof input === "string" ? JSON.parse(input) : input;
  assert(model?.format_version === formatVersion, `Unsupported Grain format version ${model?.format_version}`);
  assert(Array.isArray(model.packages), "Expected a Grain packages array");
  const coordinates = new Set();
  const symbols = new Set();
  for (const [index, pkg] of model.packages.entries()) {
    assert(packageId(pkg?.id) && typeof pkg.language === "string", `Invalid package at index ${index}`);
    const coordinate = packageCoordinate(pkg.id);
    assert(!coordinates.has(coordinate), `Duplicate Grain package ${coordinate}`);
    coordinates.add(coordinate);
    assert(Array.isArray(pkg.symbols) && Array.isArray(pkg.exports), `Missing symbols or exports for ${coordinate}`);
    for (const [index, item] of pkg.symbols.entries()) {
      assert(symbol(item), `Invalid symbol ${index} in ${coordinate}`);
      assert(!symbols.has(item.id), `Duplicate Grain symbol ${item.id}`);
      symbols.add(item.id);
    }
    for (const [index, item] of pkg.exports.entries()) {
      assert(apiExport(item), `Invalid export ${index} in ${coordinate}`);
    }
    assert(pkg.diagnostics === undefined || Array.isArray(pkg.diagnostics) && pkg.diagnostics.every(diagnostic),
      `Invalid diagnostics for ${coordinate}`);
  }
  return model;
}

function assert(condition, message) {
  if (!condition) throw new TypeError(message);
}

export function parsePackageMeta(input) {
  const meta = typeof input === "string" ? JSON.parse(input) : input;
  if (!packageId(meta?.id) || typeof meta.language !== "string"
    || !Array.isArray(meta.exports) || !Array.isArray(meta.symbols)
    || (meta.diagnostics !== undefined && (!Array.isArray(meta.diagnostics) || !meta.diagnostics.every(diagnostic)))) {
    throw new TypeError("Invalid Grain package metadata");
  }
  if (!meta.exports.every(apiExport) || !meta.symbols.every(symbolSummary)) {
    throw new TypeError("Invalid Grain package metadata");
  }
  return meta;
}
