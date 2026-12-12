import { packageCoordinate, parseApiModel } from "@graindocs/model";
import { excerptMethods } from "./excerpt.mjs";
import { resolveType } from "./types.mjs";

const releases = ["internal", "alpha", "beta", "public"];
export const rank = release => releases.indexOf(release ?? "public");
const coordinateOf = id => typeof id === "string" ? id : packageCoordinate(id);
const pathKey = path => JSON.stringify(path);
const rootEntry = { path: "." };
const conditionsOf = entry => [...new Set(entry.conditions)].sort();
export const entryKey = entry => pathKey([entry.path, conditionsOf(entry)]);
export const rootKey = entryKey(rootEntry);
// Consecutive exports usually repeat the exact same entry point. Only
// canonicalize a changed sequence (conditions are an unordered set).
function sameSequence(a, b) {
  if (a === b) return true;
  if (a.path !== b.path || a.conditions?.length !== b.conditions?.length) return false;
  for (let i = 0; i < (a.conditions?.length ?? 0); i++) {
    if (a.conditions[i] !== b.conditions[i]) return false;
  }
  return true;
}
export const selects = (selector, entry) => selector.path === entry.path
  && (!selector.conditions?.length || entryKey(selector) === entryKey(entry));

export function createCrawler(input) {
  const { packages } = parseApiModel(input);
  const symbols = new Map(packages.flatMap(pkg => pkg.symbols.map(symbol => [symbol.id, symbol])));
  return indexPackages(packages, symbols);
}

export function indexPackages(packageList, symbols) {
  const packages = new Map(packageList.map(pkg => [packageCoordinate(pkg.id), pkg]));
  const routes = new Map();
  const byPath = new WeakMap();
  const exportsInOrder = [];
  let aliases;

  for (const [key, pkg] of packages) {
    const groups = new Map();
    routes.set(key, groups);
    let route;
    for (const exported of pkg.exports) {
      if (exported.glob) continue;
      const symbol = symbols.get(exported.target.target);
      const entryPoint = exported.entry_point ?? rootEntry;
      if (!route || !sameSequence(route.entryPoint, entryPoint)) {
        const point = exported.entry_point ? entryKey(entryPoint) : rootKey;
        route = groups.get(point);
        if (!route) {
          route = { entryPoint, entries: [] };
          groups.set(point, route);
        }
      }
      const entry = { package: pkg, export: exported, symbol, release: undefined };
      route.entries.push(entry);
      exportsInOrder.push(entry);
    }
  }

  function visible(entry, minimum) {
    if (entry.release === undefined) entry.release = effectiveRelease(entry.symbol, entry.export, symbols) ?? null;
    return entry.release !== null && rank(entry.release) >= minimum;
  }
  const filter = (entries, options) => {
    const minimum = rank(options?.minimumRelease ?? "public");
    return (entries ?? []).filter(entry => visible(entry, minimum));
  };
  function* groupsFor(id, options) {
    const groups = routes.get(coordinateOf(id));
    if (!groups) return;
    if (!options?.entryPoint) {
      const root = groups.get(rootKey);
      if (root) yield root;
      return;
    }
    const point = options.entryPoint;
    if (point.conditions?.length) {
      const group = groups.get(entryKey(point));
      if (group) yield group;
      return;
    }
    let index = byPath.get(groups);
    if (!index) {
      index = new Map();
      for (const group of groups.values()) add(index, group.entryPoint.path, group);
      byPath.set(groups, index);
    }
    yield* index.get(point.path) ?? [];
  }
  function paths(id, path, options, index) {
    return [...groupsFor(id, options)].flatMap(group => filter(pathIndex(group, index).get(pathKey(path)), options));
  }
  function exportsOf(id, options) {
    if (!aliases) {
      aliases = new Map();
      for (const entry of exportsInOrder) {
        if (entry.symbol) add(aliases, entry.symbol.id, entry);
      }
    }
    return filter(aliases.get(id), options)
      .filter(entry => !options?.entryPoint || selects(options.entryPoint, entry.export.entry_point ?? rootEntry));
  }
  const resolve = reference => symbols.get(reference?.target);
  const resolveExpression = expression => resolveType(expression, id => symbols.get(id));
  const excerpts = id => excerptMethods((path, options) => paths(id, path, options, "paths"),
    resolveExpression, packages.get(coordinateOf(id))?.language);
  return {
    packages: () => packages.values(),
    resolveExcerpt: (id, excerpt, options) => excerpts(id).resolveExcerpt(excerpt, options),
    symbolsInExcerpt: (id, excerpt, options) => excerpts(id).symbolsInExcerpt(excerpt, options),
    package: id => packages.get(coordinateOf(id)),
    symbol: id => symbols.get(id),
    resolve,
    entryPoints: (id, options) => [...(routes.get(coordinateOf(id))?.values() ?? [])]
      .filter(group => group.entries.some(entry => visible(entry, rank(options?.minimumRelease ?? "public"))))
      .map(group => group.entryPoint),
    inheritedMembers: id => (symbols.get(id)?.inherited_members ?? [])
      .map(member => ({ member, symbol: resolve(member.target) })),
    events: id => (symbols.get(id)?.events ?? []).map(event => ({ event, symbol: resolve(event.target) })),
    resolveType: resolveExpression,
    resolveSignature: signature => resolveType(
      { text: signature.text, references: signature.excerpt_references }, id => symbols.get(id),
    ),
    lookup: (id, path, options) => paths(id, path, options, "paths"),
    children: (id, path = [], options) => paths(id, path, options, "parents"),
    exportsOf,
    *walk(id, options) {
      const minimum = rank(options?.minimumRelease ?? "public");
      const maxDepth = options?.maxDepth ?? Infinity;
      for (const group of groupsFor(id, options)) {
        for (const entry of group.entries) {
          if (entry.export.path.length <= maxDepth && visible(entry, minimum)) yield entry;
        }
      }
    },
  };
}

function pathIndex(group, key) {
  if (group[key]) return group[key];
  const index = new Map();
  for (const entry of group.entries) {
    const { path } = entry.export;
    if (key === "paths") add(index, pathKey(path), entry);
    else if (path.length) add(index, pathKey(path.slice(0, -1)), entry);
  }
  group[key] = index;
  return index;
}

function add(map, key, entry) {
  const values = map.get(key);
  if (values) values.push(entry);
  else map.set(key, [entry]);
}

function effectiveRelease(symbol, exported, symbols) {
  let release = rank(exported.release);
  let seen;
  for (let current = symbol; current;) {
    if (current.hidden) return undefined;
    release = Math.min(release, rank(current.release));
    const parent = symbols.get(current.parent);
    if (!parent) break;
    seen ??= new Set();
    if (seen.has(parent.id)) return undefined;
    seen.add(current.id);
    current = parent;
  }
  return releases[release];
}
