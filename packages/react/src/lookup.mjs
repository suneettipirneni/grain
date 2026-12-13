// A custom client implementing the original GrainClient contract can still
// participate in Suspense. Its cached summary promise identifies the snapshot.
const legacyLookups = new WeakMap();

export function lookupDeclaration(client, id, path, options = {}) {
  if (client.lookupDeclaration) return client.lookupDeclaration(id, path, options);
  const { entryPoint, minimumRelease, kind, overload } = options;
  const candidates = client.resolveSummaries(id, { path, entry_point: entryPoint, kind, overload }, { minimumRelease });
  if (!legacyLookups.has(candidates)) {
    legacyLookups.set(candidates, candidates.then(async matches => {
      if (!matches.length) return { status: await client.openPackage(id) ? "missing-export" : "missing-package" };
      if (matches.length > 1) return { status: "ambiguous", matches };
      const [match] = matches;
      const [pkg, symbol] = await Promise.all([
        client.openPackage(match.package), client.symbol(match.package, match.symbol.id),
      ]);
      if (!pkg || !symbol) return { status: "missing-export" };
      return { status: "found", declaration: { package: pkg, symbol } };
    }));
  }
  return legacyLookups.get(candidates);
}
