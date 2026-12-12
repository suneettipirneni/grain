import { resolveSymbol } from "./symbol.mjs";

export const rootPath = [];

export function navigationView(pkg, { path = rootPath, entryPoint, minimumRelease } = {}) {
  const options = { entryPoint, minimumRelease };
  return {
    package: pkg?.meta,
    entryPoints: pkg?.entryPoints(options) ?? [],
    matches: pkg?.lookup(path, options) ?? [],
    children: pkg?.children(path, options) ?? [],
  };
}

export function symbolView(pkg, symbol, hrefFor) {
  if (!pkg || !symbol) return undefined;
  const resolve = reference => reference?.target ? pkg.summary(reference.target) : undefined;
  return resolveSymbol({
    symbol: id => id === symbol.id ? symbol : pkg.summary(id),
    exportsOf: pkg.exportsOf,
    resolve,
    resolveType: pkg.resolveType,
    resolveSignature: pkg.resolveSignature,
    inheritedMembers: () => (symbol.inherited_members ?? []).map(member => ({ member, symbol: resolve(member.target) })),
    events: () => (symbol.events ?? []).map(event => ({ event, symbol: resolve(event.target) })),
  }, symbol.id, hrefFor);
}
