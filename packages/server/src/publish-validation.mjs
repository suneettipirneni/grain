export function sameJson(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object"
    || Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length
    && keys.every(key => Object.hasOwn(right, key) && sameJson(left[key], right[key]));
}

/** A page index may omit summaries, but must never change their meaning or ownership. */
export function validateRouteIndex(canonical, route, key) {
  const fail = () => { throw new TypeError(`Route index disagrees with canonical package for ${key}`); };
  const { summaries, retained } = validateSubset(canonical, route, fail);
  const exports = canonical.exports.filter(entry => !entry.target.target
    || !summaries.has(entry.target.target) || retained.has(entry.target.target));
  if (!sameJson(exports, route.exports)) fail();
  const roots = canonical.exports.filter(entry => JSON.stringify(entry.path.map(segment =>
    segment.replace(/[A-Z]/g, ch => ch.toLowerCase()))) === key);
  if (!roots.length || roots.some(entry => entry.glob || !retained.has(entry.target.target))) fail();
  const required = new Set(roots.map(entry => entry.target.target));
  const children = new Map();
  for (const symbol of canonical.symbols) {
    if (!children.has(symbol.parent)) children.set(symbol.parent, []);
    children.get(symbol.parent).push(symbol.id);
  }
  for (const id of required) {
    if (!retained.has(id)) fail();
    for (const child of children.get(id) ?? []) required.add(child);
  }
}

export function validateOverviewIndex(canonical, overview) {
  const fail = () => { throw new TypeError("Overview index disagrees with canonical package"); };
  const { summaries, retained } = validateSubset(canonical, overview, fail);
  const selected = new Set();
  const points = new Map();
  canonical.exports.forEach((entry, number) => {
    if (entry.path.length <= 1) selected.add(number);
    if (entry.glob) return;
    const key = JSON.stringify(entry.entry_point ?? null);
    const release = effectiveRelease(entry, summaries);
    if (!points.has(key)) {
      selected.add(number);
      points.set(key, { release, number });
    } else if (release > points.get(key).release) {
      points.set(key, { release, number });
    }
  });
  for (const { number } of points.values()) selected.add(number);
  const exports = canonical.exports.filter((_, number) => selected.has(number));
  if (!sameJson(exports, overview.exports)) fail();
  for (const entry of exports) {
    const id = entry.target.target;
    if (summaries.has(id) && !retained.has(id)) fail();
  }
}

function validateSubset(canonical, route, fail) {
  for (const field of ["id", "language", "extensions"]) {
    if (!sameJson(canonical[field], route[field])) fail();
  }
  if (route.diagnostics?.length) fail();
  const chunks = new Set(canonical.chunks);
  if (!route.chunks.every(path => chunks.has(path))) fail();
  const summaries = new Map(canonical.symbols.map(symbol => [symbol.id, symbol]));
  const retained = new Set();
  for (const symbol of route.symbols) {
    const original = summaries.get(symbol.id);
    if (retained.has(symbol.id) || !original
      || !sameJson(original, { ...symbol, chunk: original.chunk })
      || canonical.chunks[original.chunk] !== route.chunks[symbol.chunk]) fail();
    retained.add(symbol.id);
  }
  for (const id of retained) {
    const parent = summaries.get(id).parent;
    if (summaries.has(parent) && !retained.has(parent)) fail();
  }
  return { summaries, retained };
}

function effectiveRelease(entry, summaries) {
  const rank = release => ["internal", "alpha", "beta", "public"].indexOf(release ?? "public");
  let release = rank(entry.release);
  const visited = new Set();
  for (let symbol = summaries.get(entry.target.target); symbol; symbol = summaries.get(symbol.parent)) {
    if (symbol.hidden || visited.has(symbol.id)) return -1;
    visited.add(symbol.id);
    release = Math.min(release, rank(symbol.release));
  }
  return release;
}
