import { createCrawler } from "@graindocs/crawler";
import { packageCoordinate } from "@graindocs/model";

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

export function packageView(pkg) {
  const { id, language, exports, diagnostics, extensions, symbols } = pkg.meta;
  const summaries = new Map();
  let members;
  function summaryOf(id) {
    if (id === undefined) return undefined;
    if (summaries.has(id)) return summaries.get(id);
    const item = summary(pkg.summary(id));
    if (item) summaries.set(id, item);
    return item;
  }
  const route = entry => ({
    export: entry.export, release: entry.release,
    symbol: summaryOf(entry.symbol?.id) ?? summary(entry.symbol),
  });
  const declarations = new Map();
  return {
    meta: { id, language, exports, diagnostics, extensions },
    entryPoints: options => pkg.entryPoints(options),
    lookup: (path, options) => pkg.lookup(path, options).map(route),
    children: (path, options) => pkg.children(path, options).map(route),
    *walk(options) {
      for (const entry of pkg.walk(options)) yield route(entry);
    },
    exportsOf: (id, options) => pkg.exportsOf(id, options).map(route),
    summary: summaryOf,
    members(id) {
      if (!members) {
        members = new Map();
        for (const item of symbols) {
          if (!item.parent) continue;
          if (!members.has(item.parent)) members.set(item.parent, []);
          members.get(item.parent).push(item.id);
        }
      }
      return (members.get(id) ?? []).map(summaryOf);
    },
    symbol: id => {
      if (!declarations.has(id)) declarations.set(id, pkg.symbol(id));
      return declarations.get(id);
    },
    resolveType: expression => typeView(pkg.resolveType(expression), summaryOf),
    resolveSignature: signature => typeView(pkg.resolveSignature(signature), summaryOf),
  };
}

export function modelReader(input) {
  const crawler = createCrawler(input);
  return {
    ids: [...crawler.packages()].map(pkg => pkg.id),
    open(id) {
      const meta = crawler.package(id);
      if (!meta) return undefined;
      const localIds = new Set(meta.symbols.map(symbol => symbol.id));
      return packageView({
        meta,
        entryPoints: options => crawler.entryPoints(id, options),
        lookup: (path, options) => crawler.lookup(id, path, options),
        children: (path, options) => crawler.children(id, path, options),
        walk: options => crawler.walk(id, options),
        exportsOf: (symbol, options) => crawler.exportsOf(symbol, options)
          .filter(entry => packageCoordinate(entry.package.id) === id),
        summary: symbol => localIds.has(symbol) ? crawler.symbol(symbol) : undefined,
        symbol: async symbol => localIds.has(symbol) ? crawler.symbol(symbol) : undefined,
        resolveType: crawler.resolveType,
        resolveSignature: crawler.resolveSignature,
      });
    },
  };
}
