// Resolve public aliases against the export index before touching declaration bodies.
export function declaration({ path, options = {} }, lookup) {
  const parts = typeof path === "string" ? [path] : path;
  if (!parts.length) return;
  let rows = lookup(parts);
  if (!rows.length && parts[0] !== "export=") rows = lookup(["export=", ...parts]);
  const matches = rows.filter(
    (row) =>
      row &&
      (!options.kind || row.kind === options.kind) &&
      (options.overload == null || row.overload === options.overload),
  );
  const first = matches[0];
  if (!first) return;
  if (options.id) {
    const exact = matches.find((row) => row.id === options.id);
    if (exact) return exact;
  }
  // A path may refer to an overload set, or to distinct declarations with the same name.
  if (
    matches.every(
      (row) => row.id === first.id || (row.overload && first.overload && row.kind === first.kind),
    )
  )
    return first;
}
