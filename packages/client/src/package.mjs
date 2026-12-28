import { createCrawler } from "@graindoc/crawler";
import { packageCoordinate } from "@graindoc/model";
import { resolveReference } from "./references.mjs";

function summary(item) {
  if (!item) return undefined;
  const { id, name, kind, path, parent, visibility, release, hidden, overload } = item;
  return { id, name, kind, path, parent, visibility, release, hidden, overload };
}

function typeView(resolved, summaryOf) {
  const target = link => ({ ...link, symbol: summaryOf(link.reference.target) });
  return {
    parts: resolved.parts.map(part => ({ ...part, targets: part.targets.map(target) })),
    unpositioned: resolved.unpositioned.map(target),
  };
}

// The model parser guarantees globally unique symbol IDs. Record ownership
// once so opaque IDs and re-exports need no per-package probes.
export function modelReader(input) {
  const crawler = createCrawler(input);
  const packages = new Map();
  const owners = new Map();
  for (const pkg of crawler.packages()) {
    const key = packageCoordinate(pkg.id);
    const view = packageView(crawler, pkg, key, owners);
    packages.set(key, view);
    for (const symbol of pkg.symbols) owners.set(symbol.id, key);
  }
  return {
    ids: [...packages.values()].map(view => view.meta.id),
    open: key => packages.get(key),
    find: (origin, reference, minimumRelease) =>
      resolveReference(packages, owners, origin, reference, minimumRelease),
  };
}

function packageView(crawler, pkg, key, owners) {
  const { id, language, exports, diagnostics, extensions, symbols } = pkg;
  const summaries = new Map();
  const declarations = new Map();
  const local = id => owners.get(id) === key ? crawler.symbol(id) : undefined;
  function summaryOf(id) {
    if (owners.get(id) !== key) return;
    if (!summaries.has(id)) summaries.set(id, summary(crawler.symbol(id)));
    return summaries.get(id);
  }
  const route = entry => ({
    export: entry.export, release: entry.release,
    symbol: summaryOf(entry.symbol?.id) ?? summary(entry.symbol),
  });
  let members;
  return {
    meta: { id, language, exports, diagnostics, extensions },
    entryPoints: options => crawler.entryPoints(key, options),
    lookup: (path, options) => crawler.lookup(key, path, options).map(route),
    children: (path, options) => crawler.children(key, path, options).map(route),
    *walk(options) {
      for (const entry of crawler.walk(key, options)) yield route(entry);
    },
    exportsOf: (id, options) => crawler.exportsOf(id, options).filter(entry => entry.package === pkg).map(route),
    summary: summaryOf,
    members(id) {
      if (!id) return [];
      members ??= Map.groupBy(symbols, symbol => symbol.parent);
      return (members.get(id) ?? []).map(item => summaryOf(item.id));
    },
    symbol(id) {
      if (!declarations.has(id)) declarations.set(id, Promise.resolve(local(id)));
      return declarations.get(id);
    },
    resolveType: expression => typeView(crawler.resolveType(expression), summaryOf),
    resolveSignature: signature => typeView(crawler.resolveSignature(signature), summaryOf),
  };
}
