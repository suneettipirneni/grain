import { packageCoordinate, parseFragmentManifest, parsePackageMeta, parseSymbolChunk } from "@graindoc/model";
import { symbolTree } from "./tree.mjs";
import { indexPackages } from "./crawler.mjs";
import { excerptMethods } from "./excerpt.mjs";
import { resolveType } from "./types.mjs";

const coordinateOf = id => typeof id === "string" ? id : packageCoordinate(id);
const routeKey = path => JSON.stringify(path.map(segment => segment.replace(/[A-Z]/g, ch => ch.toLowerCase())));

export function createFragmentCrawler(input, load, openIndex) {
  const { packages } = parseFragmentManifest(input);
  const entries = new Map(packages.map(pkg => [packageCoordinate(pkg.id), pkg]));
  if (entries.size !== packages.length) throw new TypeError("Duplicate Grain fragment package");
  const open = new Map();
  const views = new Map();
  const chunks = new Map();
  const loadChunk = file => cached(chunks, file, async () => symbolsById(parseSymbolChunk(await load(file))));
  async function openView(coordinate, file) {
    const fallback = async () => ({ package: await crawler.openPackage(coordinate), scoped: false });
    if (!file || open.has(coordinate)) return fallback();
    return cached(views, JSON.stringify([coordinate, file]), async () => {
      const value = await load(file, true);
      if (value === undefined) return fallback();
      const meta = parsePackageMeta(value);
      if (packageCoordinate(meta.id) !== coordinate) throw new TypeError("Grain route metadata does not match manifest");
      return { package: packageView(meta, loadChunk), scoped: true };
    });
  }
  const crawler = {
    packages: () => packages.values(),
    async prefetch(id, path) {
      const hints = entries.get(coordinateOf(id))?.prefetch;
      if (!hints) return;
      const key = routeKey(path);
      if (!Object.hasOwn(hints.routes, key)) return;
      await Promise.allSettled(hints.routes[key].map(index => loadChunk(hints.chunks[index])));
    },
    async openRoute(id, path) {
      const coordinate = coordinateOf(id);
      const entry = entries.get(coordinate);
      if (!entry) return undefined;
      const key = routeKey(path);
      const file = entry.routes && Object.hasOwn(entry.routes, key) && entry.routes[key];
      if (file && !open.has(coordinate)) void crawler.prefetch(id, path);
      return openView(coordinate, file);
    },
    async openOverview(id) {
      const coordinate = coordinateOf(id);
      const entry = entries.get(coordinate);
      return entry && openView(coordinate, entry.overview);
    },
    async openPackage(id) {
      const coordinate = coordinateOf(id);
      const entry = entries.get(coordinate);
      if (!entry) return undefined;
      return cached(open, coordinate, async () => {
        const opened = await openIndex?.(entry);
        const index = !opened && entry.index ? await load(entry.index, true) : undefined;
        const meta = opened?.meta ?? parsePackageMeta(index === undefined ? await load(entry.meta) : index);
        if (packageCoordinate(meta.id) !== coordinate) throw new TypeError("Grain package metadata does not match manifest");
        return packageView(meta, loadChunk, opened?.summary ? opened : undefined);
      });
    },
  };
  return crawler;
}

function navigation(meta) {
  const summaries = symbolsById(meta.symbols);
  if (summaries.size !== meta.symbols.length) throw new TypeError("Duplicate Grain symbol in package index");
  let navigation, members;
  const routes = () => navigation ??= indexPackages([meta], summaries);
  const route = ({ export: exported, release, symbol }) => ({ export: exported, release, symbol });
  return {
    entryPoints: options => routes().entryPoints(meta.id, options),
    lookup: (path, options) => routes().lookup(meta.id, path, options).map(route),
    children: (path, options) => routes().children(meta.id, path, options).map(route),
    *walk(options) {
      for (const entry of routes().walk(meta.id, options)) yield route(entry);
    },
    exportsOf: (id, options) => routes().exportsOf(id, options).map(route),
    summary: id => summaries.get(id),
    membersOf(id) {
      if (!members) {
        members = new Map();
        for (const item of meta.symbols) {
          const group = members.get(item.parent);
          if (group) group.push(item);
          else members.set(item.parent, [item]);
        }
      }
      return members.get(id)?.slice() ?? [];
    },
  };
}

// Open an individual package without manufacturing a manifest or file loader.
export function createPackageView(input, load) {
  const meta = parsePackageMeta(input);
  const chunks = new Map();
  const view = packageView(meta, (_, index) => cached(chunks, index,
    async () => symbolsById(parseSymbolChunk(await load(index)))));
  // Keep a stable promise for repeated reads without retaining arbitrary misses.
  const pending = new Map();
  return { ...view, symbol: id => view.summary(id)
    ? cached(pending, id, () => view.symbol(id))
    : Promise.resolve(undefined) };
}

// Synchronous sources already own the bytes. Cache each validated block once.
export function indexPackage(input, read, { mode = "lazy" } = {}) {
  const meta = parsePackageMeta(input);
  const routes = navigation(meta);
  const chunks = new Map();
  function block(index) {
    if (!chunks.has(index)) chunks.set(index, symbolsById(parseSymbolChunk(read(index))));
    return chunks.get(index);
  }
  if (mode === "eager") meta.chunks.forEach((_, i) => block(i));
  return {
    ...packageIndex(meta, routes),
    declaration(id) {
      const summary = routes.summary(id);
      if (summary) return requiredSymbol(block(summary.chunk), id);
    },
  };
}

function packageIndex(meta, routes) {
  const resolve = expression => resolveType(expression, routes.summary);
  return {
    meta,
    ...routes,
    // Export paths and declaration parents can differ for aliases. Resolve by
    // export first, then navigate the actual declaration tree.
    resolve(path, options = {}) {
      const parts = typeof path === "string" ? [path] : path;
      const matches = routes.lookup(parts, options);
      let found;
      for (const { symbol } of matches) {
        if (!symbol || (options.kind && symbol.kind !== options.kind)) continue;
        if (options.overload != null && symbol.overload !== options.overload) continue;
        if (found && found.id !== symbol.id) return undefined;
        found = symbol;
      }
      return found && symbolTree(this).get(found.id);
    },
    ...excerptMethods(routes.lookup, resolve, meta.language),
    resolveType: resolve,
    resolveSignature: signature => resolve({ text: signature.text, references: signature.excerpt_references }),
  };
}

function packageView(meta, loadChunk, routes = navigation(meta)) {
  return {
    ...packageIndex(meta, routes),
    async symbol(id) {
      const summary = routes.summary(id);
      if (!summary) return undefined;
      const contents = await loadChunk(meta.chunks[summary.chunk], summary.chunk);
      return requiredSymbol(contents, id);
    },
  };
}

function requiredSymbol(contents, id) {
  const symbol = contents.get(id);
  if (!symbol) throw new TypeError(`Grain symbol chunk is missing ${id}`);
  return symbol;
}

function symbolsById(symbols) {
  const byId = new Map();
  for (const symbol of symbols) byId.set(symbol.id, symbol);
  return byId;
}

function cached(cache, key, load) {
  if (!cache.has(key)) {
    cache.set(key, load().catch(error => {
      cache.delete(key);
      throw error;
    }));
  }
  return cache.get(key);
}
