// A binding is identified by its first declaration. Never split opaque IDs or
// collapse unrelated import/require variants just because their paths match.
export function relations(rows, read) {
  const primary = new Map(rows.map((row) => [row.id, row.id]));
  const groups = new Map();
  function root(id) {
    while (primary.has(id) && primary.get(id) !== id) id = primary.get(id);
    return id;
  }
  for (const row of rows) {
    if (row.overload) {
      const key = JSON.stringify([row.parent, row.path, row.kind]);
      const previous = groups.get(key);
      if (previous && previous.overload + 1 === row.overload) primary.set(row.id, root(previous.id));
      groups.set(key, row);
    }
  }
  // Full model indexes can retain explicit merge edges outside their summaries.
  const mergeable = (row) => ["interface", "namespace", "enum"].includes(row.kind);
  const parts = Map.groupBy(rows.filter(mergeable), (row) => JSON.stringify([row.path, row.kind]));
  for (const group of parts.values()) {
    if (group.length < 2) continue;
    for (const row of group) {
      for (const edge of row.relations ?? read?.(row.id)?.relations ?? []) {
        const other = edge.target?.target;
        if (edge.kind === "merged-declaration" && primary.has(other) && root(row.id) !== root(other))
          primary.set(root(other), root(row.id));
      }
    }
  }
  const bindings = new Map();
  for (const row of rows) {
    const id = root(row.id);
    primary.set(row.id, id);
    if (!bindings.has(id))
      bindings.set(id, {
        id,
        name: row.name,
        path: row.path,
        parentId: row.parent == null ? undefined : root(row.parent),
      });
  }
  return { primary, bindings };
}

// An overload list creates just one export for each public alias.
export function* exportRows(view, primary, pathFilter, entryFilter) {
  const paths = entryFilter
    ? [entryFilter]
    : new Set(view.entryPoints({ minimumRelease: "internal" }).map((point) => point.path));
  const seen = new Set();
  for (const entryPoint of paths) {
    const options = { minimumRelease: "internal", entryPoint: { path: entryPoint } };
    const rows = pathFilter ? view.lookup(pathFilter, options) : view.walk(options);
    for (const item of rows) {
      const symbolId = primary.get(item.symbol?.id);
      if (symbolId == null) continue;
      const { path, entry_point } = item.export;
      const conditions = [...new Set(entry_point?.conditions)].sort();
      const key = JSON.stringify([symbolId, entryPoint, conditions, path]);
      if (seen.has(key)) continue;
      seen.add(key);
      yield { symbolId, path, entryPoint, conditions, release: item.release };
    }
  }
}

const indexes = new WeakMap();
export function tableRows(source, plan) {
  const { meta } = source;
  let index = indexes.get(meta);
  if (!index) {
    index = relations(meta.symbols, source.declaration?.bind(source));
    indexes.set(meta, index);
  }
  const { primary, bindings } = index;
  const match = (key) => plan.filters.find((f) => f.column.key === key && !f.negate && !f.inArray)?.value;
  const id = match("id");
  if (plan.table === "bindings") {
    if (id == null) return bindings.values();
    return bindings.has(id) ? [bindings.get(id)] : [];
  }
  if (plan.table === "exports") {
    if (!index.paths && match("path") && source.lookup)
      return exportRows(source, primary, match("path"), match("entryPoint"));
    if (!index.paths) {
      index.exports = [...exportRows(source, primary)];
      index.paths = Map.groupBy(index.exports, (row) => JSON.stringify(row.path));
    }
    const path = match("path");
    return path ? (index.paths.get(JSON.stringify(path)) ?? []) : index.exports;
  }
  if (id != null && source.summary) {
    const row = source.summary(id);
    return row ? [{ ...row, symbolId: primary.get(id) }] : [];
  }
  const symbolId = match("symbolId");
  if (symbolId != null) {
    index.bySymbol ??= Map.groupBy(meta.symbols, (row) => primary.get(row.id));
    return (index.bySymbol.get(symbolId) ?? []).map((row) => ({ ...row, symbolId }));
  }
  index.declarations ??= meta.symbols.map((row) => ({ ...row, symbolId: primary.get(row.id) }));
  return index.declarations;
}
