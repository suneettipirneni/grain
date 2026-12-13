import { packageCoordinate } from "@graindocs/model";

export function createReferenceResolver(list, open) {
  let catalog;
  const owners = new Map();

  async function byId(origin, target, explicit, packages) {
    const separator = target.indexOf("#");
    const prefix = separator === -1 ? undefined : target.slice(0, separator);
    const hint = packages.has(prefix) ? prefix : undefined;
    const preferred = new Set([explicit, hint, origin].filter(Boolean));
    const candidates = explicit || hint
      ? preferred
      : new Set([...preferred, owners.get(target), ...packages.keys()].filter(Boolean));
    for (const candidate of candidates) {
      const pkg = await open(candidate);
      const symbol = pkg?.summary(target);
      if (symbol) {
        owners.set(target, candidate);
        return [{ package: pkg.meta.id, symbol }];
      }
    }
    return [];
  }

  async function find(origin, reference, options, visited, route) {
    if (!route && !reference.target && !reference.package && !reference.path?.length) return [];
    catalog ??= list().then(ids => new Map(ids.map(id => [packageCoordinate(id), id])));
    const packages = await catalog;
    const originPackage = packages.get(origin);
    const selector = reference.package;
    const ecosystem = selector?.ecosystem ?? originPackage?.ecosystem;
    const explicit = selector?.version && ecosystem
      ? packageCoordinate({ ecosystem, name: selector.name, version: selector.version })
      : undefined;
    if (reference.target) return byId(origin, reference.target, explicit, packages);

    let target = explicit;
    if (!selector || (!selector.version && selector.name === originPackage?.name && ecosystem === originPackage?.ecosystem)) {
      target = origin;
    } else if (!target) {
      const matches = [...packages].filter(([, id]) => id.name === selector.name
        && (!ecosystem || id.ecosystem === ecosystem)
        && (!selector.version || id.version === selector.version));
      if (matches.length === 1) target = matches[0][0];
    }
    if (!target) return [];
    const { path = [], entry_point: entryPoint, kind, overload } = reference;
    const key = JSON.stringify([target, path, entryPoint, kind, overload]);
    if (visited.has(key)) return [];
    visited.add(key);

    const pkg = route ?? await open(target);
    const matches = new Map();
    for (const entry of pkg?.lookup(path, { minimumRelease: options?.minimumRelease, entryPoint }) ?? []) {
      const ref = entry.export.target;
      const local = ref.target && pkg.summary(ref.target);
      const found = local ? [{ package: pkg.meta.id, symbol: local }] : await find(target, ref, options, visited);
      for (const result of found) {
        const { symbol } = result;
        if ((!kind || kind === symbol.kind) && (overload === undefined || overload === symbol.overload)) {
          matches.set(JSON.stringify([packageCoordinate(result.package), symbol.id]), result);
        }
      }
    }
    visited.delete(key);
    return [...matches.values()];
  }

  return (origin, reference, options, route) => find(origin, reference, options, new Set(), route);
}
