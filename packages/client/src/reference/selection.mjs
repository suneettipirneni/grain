import { Reference } from "@graindoc/model/reference";

export function declarationId(id) {
  if (typeof id !== "string" || !id || id.length > 2048) throw new TypeError("Invalid declaration ID");
  return id;
}

export function selection(input) {
  const query = typeof input === "string" ? new Reference(input) : Array.isArray(input) ? { path: input } : input;
  if (query?.package) throw new TypeError("Expected a local declaration path");
  if (!query || typeof query !== "object") throw new TypeError("Expected a declaration path or selector");
  const { id, kind, overload } = query;
  const path = query.path ?? [];
  if (!Array.isArray(path) || path.length > 128 || path.some(p => typeof p !== "string" || !p || p.length > 2048)) {
    throw new TypeError("Invalid declaration path");
  }
  if (id !== undefined) declarationId(id);
  if (!path.length && !id) throw new TypeError("Expected a declaration path or ID");
  if (kind !== undefined && (typeof kind !== "string" || !kind)) throw new TypeError("Invalid declaration kind");
  if (overload !== undefined && (!Number.isSafeInteger(overload) || overload < 1)) {
    throw new TypeError("Expected a positive overload number");
  }
  return { path: path.slice(), id, kind, overload };
}

function choice({ id, kind, overload }) {
  return { id, kind, ...(overload === undefined ? {} : { overload }) };
}

// An overload group is one binding. Unrelated declarations can share a path,
// a name and even an overload number. Never guess between them.
export function select(rows, { id, kind, overload }) {
  const unique = new Map(rows.map(row => [row.id, row]));
  const matches = [...unique.values()].filter(row => (!id || id === row.id)
    && (!kind || kind === row.kind) && (overload === undefined || overload === row.overload));
  if (!matches.length) return;
  const [first] = matches;
  if (matches.length > 1 && !(first.symbolId !== undefined && matches.every(row =>
    row.overload && row.kind === first.kind && row.symbolId === first.symbolId))) {
    return { status: "ambiguous", choices: matches.map(choice) };
  }
  return { status: "found", selected: first, choices: [...unique.values()].map(choice) };
}
