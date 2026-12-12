import { apiExport, entryPoint } from "./validate.mjs";

const visibilities = ["private", "package", "protected", "public"];
const releases = ["internal", "alpha", "beta", "public"];
const ordinal = (number, length) => Number.isSafeInteger(number) && number >= 0 && number < length;

export function decodeCompactIndex(index) {
  const { index_version, strings, symbols: rows, exports: routes, ...meta } = index;
  const points = index_version === 2 ? meta.entry_points : undefined;
  if (index_version === 2) {
    if (!Array.isArray(points) || !points.every(entryPoint)) {
      throw new TypeError("Invalid compact Grain entry points");
    }
    delete meta.entry_points;
  }
  if ((index_version !== 1 && index_version !== 2) || !Array.isArray(strings) || !strings.every(value => typeof value === "string")) {
    throw new TypeError("Invalid compact Grain package index");
  }
  const { ecosystem, name, version } = meta.id;
  const prefix = `${ecosystem}:${name}@${version}#`;
  const symbols = rows.map(row => {
    if (!Array.isArray(row) || row.length !== 8) throw new TypeError("Invalid compact Grain symbol");
    const [id, name, kind, path, parent, flags, overload, chunk] = row;
    if (typeof id !== "string" || !ordinal(name, strings.length) || !ordinal(kind, strings.length)
      || !Array.isArray(path)
      || (parent !== null && typeof parent !== "string" && !ordinal(parent, rows.length))
      || !ordinal(flags, 64) || (overload !== null && !ordinal(overload, 2 ** 32))
      || !ordinal(chunk, meta.chunks.length)) {
      throw new TypeError("Invalid compact Grain symbol");
    }
    const symbol = {
      id: flags & 32 ? prefix + id : id,
      name: strings[name], kind: strings[kind],
      path: path.map(part => {
        if (!ordinal(part, strings.length)) throw new TypeError("Invalid compact Grain symbol");
        return strings[part];
      }),
      visibility: visibilities[flags & 3], release: releases[(flags >> 2) & 3],
    };
    if (flags & 16) symbol.hidden = true;
    if (overload !== null) symbol.overload = overload;
    symbol.chunk = chunk;
    return symbol;
  });
  for (let i = 0; i < rows.length; i++) {
    const parent = rows[i][4];
    if (parent !== null) symbols[i].parent = typeof parent === "string" ? parent : symbols[parent].id;
  }
  const exports = routes.map(row => {
    let point;
    if (points && Array.isArray(row)) {
      if (row.length !== 2 || !Number.isSafeInteger(row[0]) || !ordinal(row[1], points.length)) {
        throw new TypeError("Invalid compact Grain export");
      }
      point = points[row[1]];
      row = row[0];
    }
    if (typeof row !== "number") {
      if (!apiExport(row)) throw new TypeError("Invalid compact Grain export");
      return row;
    }
    const typeOnly = row < 0;
    const index = typeOnly ? -row - 1 : row;
    if (!ordinal(index, symbols.length)) throw new TypeError("Invalid compact Grain export");
    const symbol = symbols[index];
    const target = {};
    if (symbol.path.length) target.path = symbol.path;
    target.kind = symbol.kind;
    if (symbol.overload !== undefined) target.overload = symbol.overload;
    target.target = symbol.id;
    target.absolute = true;
    const exported = { path: symbol.path, target };
    if (point) exported.entry_point = point;
    if (typeOnly) exported.type_only = true;
    return exported;
  });
  return { ...meta, symbols, exports };
}
