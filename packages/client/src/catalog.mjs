// Generated modules carry only the package aliases at runtime. Reuse the
// underlying client's snapshot for typed and dynamic reads alike.
export function catalogPackage(catalog, name) {
  if (!Object.hasOwn(catalog.packages, name)) {
    throw new TypeError(`Unknown or ambiguous Grain package "${name}". Use an exact coordinate or regenerate the catalog.`);
  }
  return catalog.packages[name];
}

export function catalogPath(path) {
  if (Array.isArray(path)) return path;
  if (path === "") return [];
  if (!path.includes("\\")) return path.split(".");
  const parts = [""];
  let escaped = false;
  for (const char of path) {
    if (!escaped && char === "\\") {
      escaped = true;
      continue;
    }
    if (!escaped && char === ".") parts.push("");
    else parts[parts.length - 1] += char;
    escaped = false;
  }
  return parts;
}

export function bindCatalog(client, catalog) {
  const id = name => catalogPackage(catalog, name);
  return {
    client,
    catalog,
    openPackage: name => client.openPackage(id(name)),
    openOverview: name => client.openOverview(id(name)),
    openRoute: (name, path) => client.openRoute(id(name), catalogPath(path)),
    prefetch: (name, path) => client.prefetch(id(name), catalogPath(path)),
    openDeclaration: (name, path, options) => client.openDeclaration(id(name), catalogPath(path), options),
    lookupDeclaration: (name, path, options) => client.lookupDeclaration(id(name), catalogPath(path), options),
  };
}
