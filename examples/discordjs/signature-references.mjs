import { packageCoordinate } from "../../packages/model/src/parse.mjs";
import { resolveSiteReference } from "./navigation.mjs";
import { visible } from "./page.mjs";
import { packageSlug, routeFor, siteKind, validDeclarationName, validSegment } from "./routes.mjs";

function references(signature) {
  const expressions = [
    signature.result_type, signature.declared_type,
    ...(signature.parameters ?? []).map(parameter => parameter.type),
    ...(signature.heritage ?? []).map(item => item.type),
    ...(signature.generics ?? []).flatMap(item => [...(item.bounds ?? []), item.default]),
  ];
  return [...(signature.excerpt_references ?? []), ...expressions.flatMap(item => item?.references ?? [])];
}

export async function declarationLinks(client, index, declarations, owners, locals) {
  const external = new Map();
  for (const declaration of declarations) {
    const origin = owners.get(declaration.id)?.id ?? index.id;
    const signatures = [declaration.signature, ...(declaration.inherited_members ?? []).map(item => item.signature).filter(Boolean)];
    for (const { reference } of signatures.flatMap(references)) {
      if (resolveSiteReference(index, reference, locals)) continue;
      // A generic parameter or other declaration local to this signature has no page.
      if (!reference.package && (!reference.target || reference.target.startsWith(`${packageCoordinate(origin)}#`))) continue;
      const key = JSON.stringify(reference);
      if (!external.has(key)) external.set(key, targetRoute(client, index, origin, reference));
    }
  }
  const resolved = new Map(await Promise.all([...external].map(async ([key, pending]) => [key, await pending])));
  return reference => resolveSiteReference(index, reference, locals) ?? resolved.get(JSON.stringify(reference));
}

async function targetRoute(client, index, origin, reference) {
  const matches = await client.resolveSummaries(origin, reference, { minimumRelease: "beta" });
  if (matches.length !== 1) return undefined;
  const [{ package: id, symbol }] = matches;
  if (index.routes.has(symbol.id)) return index.routes.get(symbol.id);
  if (!visible(symbol)) return undefined;
  const packageName = packageSlug(id.name);
  if (!validSegment(packageName)) return undefined;
  const pkg = await client.openPackage(id);
  const parent = pkg.summary(symbol.parent);
  const declaration = parent ?? symbol;
  const kind = siteKind(declaration.kind);
  if (!kind || !visible(declaration)) return undefined;
  const exports = pkg.exportsOf(declaration.id, { minimumRelease: "beta" })
    .map(entry => entry.export)
    .filter(entry => entry.path.length === 1 && validDeclarationName(entry.path[0]));
  const path = entry => entry.entry_point?.path ?? ".";
  const route = exports.find(entry => path(entry) === (reference.entry_point?.path ?? ".")) ?? exports[0];
  if (!route) return undefined;
  const anchor = parent ? `#${encodeURIComponent(symbol.name)}` : "";
  return { displayName: symbol.name, packageName, version: id.version, uri: routeFor(route.path[0], kind, path(route)) + anchor };
}
