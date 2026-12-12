// Node-only adapter for compact indexes written by grain registry --format registry-cache.
import { createRequire } from "node:module";
import { isAbsolute } from "node:path";
import { parsePackageMeta } from "@graindocs/model";
import { entryKey, rank, rootKey, selects } from "./crawler.mjs";
import { createFragmentCrawler } from "./fragments.mjs";

// Full export objects must cross back to JS for validation. On metadata
// dominated by aliases or external links, parsing those objects twice costs
// more than building the JS index. Sample the encoded export table in place.
function preferJS(bytes) {
  if (bytes.length < 256 * 1024) return true;
  const start = bytes.indexOf('"exports":[');
  if (start < 0) return true;
  const sample = bytes.subarray(start, start + 64 * 1024);
  let objects = 0;
  for (let i = sample.indexOf('"target":{'); i !== -1; i = sample.indexOf('"target":{', i + 10)) {
    if (++objects >= 128) return true;
  }
  return false;
}

export function createNativeFragmentCrawler(input, read, addonPath, { adaptive = false } = {}) {
  if (!isAbsolute(addonPath)) throw new TypeError("Expected an absolute path to the Grain Node addon");
  const { openIndex } = createRequire(import.meta.url)(/* turbopackIgnore: true */ addonPath);
  const load = async (file, optional) => JSON.parse((await read(file, optional)).toString("utf8"));
  return createFragmentCrawler(input, load, async entry => {
    if (entry.index || entry.routes || entry.overview) return;
    const bytes = await read(entry.meta);
    // Legacy metadata, including offline caches, uses the ordinary JS parser.
    if (!bytes.toString("utf8", 0, 17).startsWith('{"index_version":') || (adaptive && preferJS(bytes))) {
      return { meta: parsePackageMeta(bytes.toString("utf8")) };
    }
    return navigation(await openIndex(bytes));
  });
}

function navigation(index) {
  const [header, points, groups] = JSON.parse(index.header());
  // Check package identity, paths and full exports with the public decoder
  // before allowing any chunk reads from this snapshot.
  const { exports: full, ...fields } = parsePackageMeta(header);
  const summaries = new Map();
  function remember(symbol) {
    if (!symbol) return undefined;
    const existing = summaries.get(symbol.id);
    if (existing) return existing;
    summaries.set(symbol.id, symbol);
    return symbol;
  }
  const summary = id => typeof id === "string" ? summaries.get(id) ?? remember(JSON.parse(index.summary(id))) : undefined;
  const membersOf = id => JSON.parse(index.summaries(id)).map(remember);
  const entries = groups.map(([point, highest], i) => ({ point, highest: highest === null ? -1 : rank(highest), i }));
  const all = entries.map(e => e.i);
  const root = entries.filter(e => entryKey(e.point) === rootKey).map(e => e.i);
  const byPath = new Map();
  for (const entry of entries) {
    const group = byPath.get(entry.point.path);
    if (group) group.push(entry.i);
    else byPath.set(entry.point.path, [entry.i]);
  }
  function selected(point) {
    const ids = byPath.get(point.path) ?? [];
    return point.conditions?.length ? ids.filter(i => selects(point, entries[i].point)) : ids;
  }

  function route([item, code, release]) {
    const symbol = remember(item);
    if (Array.isArray(code)) return { export: full[code[0]], symbol, release };
    // Zero means the root. Negative codes encode type-only as -(ordinal + 1).
    const ordinal = code < 0 ? -code - 1 : code;
    const target = { kind: symbol.kind, target: symbol.id, absolute: true };
    if (symbol.path.length) target.path = symbol.path;
    if (symbol.overload !== undefined) target.overload = symbol.overload;
    const exported = { path: symbol.path, target };
    if (ordinal) exported.entry_point = points[ordinal - 1];
    if (code < 0) exported.type_only = true;
    return { export: exported, symbol, release };
  }

  // A page reads the root list for both pagination and the sidebar. Retain
  // just the last list, so changing condition sets cannot grow a query cache.
  let previous;
  function query(action, path, options) {
    const point = options?.entryPoint;
    const minimum = rank(options?.minimumRelease);
    const ids = point ? selected(point) : action === "aliases" ? all : root;
    const depth = action === "walk" ? options?.maxDepth ?? Infinity : Infinity;
    if (depth < 0) return [];
    const cacheKey = action === "children" && !path.length ? JSON.stringify([minimum, ids]) : undefined;
    if (cacheKey && previous?.key === cacheKey) return previous.rows.slice();
    const rows = JSON.parse(index.query(action, path, ids, minimum, Math.min(depth, 0xffffffff))).map(route);
    if (cacheKey) previous = { key: cacheKey, rows: rows.slice() };
    return rows;
  }
  let symbols, exports, diagnostics;
  const meta = {
    ...fields,
    get symbols() { return symbols ??= membersOf(); },
    get exports() { return exports ??= query("all", []).map(row => row.export); },
    get diagnostics() { return diagnostics ??= JSON.parse(index.diagnostics()); },
  };
  return {
    meta,
    summary,
    membersOf,
    entryPoints: options => entries.filter(e => e.highest >= rank(options?.minimumRelease)).map(e => e.point),
    lookup: (path, options) => query("lookup", path, options),
    children: (path = [], options) => query("children", path, options),
    exportsOf: (id, options) => query("aliases", [id], options),
    *walk(options) { yield* query("walk", [], options); },
  };
}
