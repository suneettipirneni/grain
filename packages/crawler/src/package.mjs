import { parsePackageMeta } from "@graindoc/model";
import { symbolTree } from "./tree.mjs";
import { indexPackages } from "./crawler.mjs";
import { excerptMethods } from "./excerpt.mjs";
import { resolveType } from "./types.mjs";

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

// The caller chooses the storage engine. IDs remain opaque across SQLite,
// workers and framework loaders. Only successful reads stay in this view.
export function createPackageView(input, read) {
  const meta = parsePackageMeta(input);
  const routes = navigation(meta);
  const pending = new Map();
  const missing = Promise.resolve(undefined);
  return {
    ...packageIndex(meta, routes),
    symbol(id) {
      if (!routes.summary(id)) return missing;
      return cached(pending, id, async () => {
        const item = await read(id);
        if (!item) pending.delete(id);
        else if (item.id !== id) throw new TypeError("Unexpected declaration ID");
        return item;
      });
    },
  };
}

export function indexPackage(input, read) {
  const meta = parsePackageMeta(input);
  const routes = navigation(meta);
  return {
    ...packageIndex(meta, routes),
    declaration(id) {
      if (!routes.summary(id)) return;
      const item = read(id);
      if (item?.id !== id) throw new TypeError("Missing declaration " + id);
      return item;
    },
  };
}
