import { packageCoordinate } from "@graindoc/model";

export function resolveReference(packages, owners, origin, reference, minimumRelease) {
  const visiting = new Set();
  function find(origin, reference) {
    const { package: selector, target, path = [], entry_point: entryPoint, kind, overload } = reference;
    if (!target && !selector && !path.length) return [];
    const source = packages.get(origin)?.meta.id;
    const ecosystem = selector?.ecosystem ?? source?.ecosystem;
    const exact = selector?.version && ecosystem
      ? packageCoordinate({ ecosystem, name: selector.name, version: selector.version })
      : undefined;
    if (target) {
      const owner = owners.get(target);
      if (!owner) return [];
      const prefix = target.split("#", 1)[0];
      const hint = target.includes("#") && packages.has(prefix) ? prefix : undefined;
      if ((exact || hint) && owner !== exact && owner !== hint && owner !== origin) return [];
      const view = packages.get(owner);
      return [{ package: view.meta.id, symbol: view.summary(target) }];
    }

    let key = exact;
    if (!selector || (!selector.version && selector.name === source?.name && ecosystem === source?.ecosystem)) {
      key = origin;
    } else if (!key) {
      for (const [candidate, view] of packages) {
        const id = view.meta.id;
        if (id.name !== selector.name || (ecosystem && id.ecosystem !== ecosystem)) continue;
        if (selector.version && id.version !== selector.version) continue;
        if (key) return []; // Ambiguous across releases.
        key = candidate;
      }
    }
    const pkg = packages.get(key);
    if (!pkg) return [];
    const route = JSON.stringify([key, path, entryPoint, kind, overload]);
    if (visiting.has(route)) return [];
    visiting.add(route);
    const matches = new Map();
    for (const entry of pkg.lookup(path, { minimumRelease, entryPoint })) {
      for (const result of find(key, entry.export.target)) {
        const { symbol } = result;
        if ((!kind || kind === symbol.kind) && (overload === undefined || overload === symbol.overload)) {
          matches.set(symbol.id, result);
        }
      }
    }
    visiting.delete(route);
    return [...matches.values()];
  }
  return find(origin, reference);
}
