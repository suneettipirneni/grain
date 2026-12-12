const kinds = {
  class: "Class", interface: "Interface", enum: "Enum", function: "Function",
  "type-alias": "TypeAlias", variable: "Variable", namespace: "Namespace",
};
const declarationFiles = new Set(Object.values(kinds).map(kind => kind.toLowerCase()));

export function declarationFileName(file) {
  const match = /^(.+)\.([^.]+)\.api\.json$/.exec(file);
  if (match && declarationFiles.has(match[2])) return match[1];
}

export function packageSlug(name) {
  return name.startsWith("@discordjs/") ? name.slice("@discordjs/".length) : name;
}

export function validSegment(value) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9._+-]*$/i.test(value);
}

export function validDeclarationName(value) {
  return typeof value === "string" && /^[a-z0-9_$][a-z0-9._$+-]*$/i.test(value);
}

export function siteKind(kind) {
  return kinds[kind];
}

export function siteEntries(pkg) {
  const entries = new Map();
  for (const item of pkg.exports) {
    if (item.path.length !== 1 || item.glob) continue;
    const name = item.path[0];
    if (!validDeclarationName(name)) continue;
    const point = item.entry_point?.path ?? ".";
    const conditions = item.entry_point?.conditions ?? [];
    if (!entries.has(point)) entries.set(point, new Map());
    const routes = entries.get(point);
    if (!routes.has(name)) routes.set(name, []);
    routes.get(name).push({ item, conditions });
  }
  return entries;
}

export function entrySegments(point) {
  return point === "." ? [] : point.replace(/^\.\//, "").split("/");
}

export function routeFor(name, kind, point = ".") {
  return [...entrySegments(point).map(encodeURIComponent), `${encodeURIComponent(name)}:${kind}`].join("/");
}
