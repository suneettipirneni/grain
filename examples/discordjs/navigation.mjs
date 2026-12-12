import { safeSymbolLink } from "../../packages/model/src/parse.mjs";

import { safeUrl } from "./content.mjs";
import { visible } from "./page.mjs";
import { entrySegments, packageSlug, routeFor, siteKind, validDeclarationName } from "./routes.mjs";

const navigation = { minimumRelease: "beta" };
const entryName = entry => entrySegments(entry?.path ?? ".").join("/");
const imports = point => Number(Boolean(point.conditions?.includes("import")));

export async function indexPackage(client, pkg) {
  const { id } = pkg.meta;
  const entryPoints = pkg.entryPoints(navigation);
  const points = entryPoints.length ? entryPoints : [{ path: "." }];
  const files = new Map();
  const routes = new Map();
  const sitemaps = new Map();
  const entries = [];
  const packageName = packageSlug(id.name);
  points.sort((a, b) => imports(b) - imports(a));
  for (const point of points) {
    const entry = entryName(point);
    if (entries.includes(entry)) continue;
    entries.push(entry);
    const prefix = entry ? entry.replaceAll("/", ".") + "." : "";
    const sitemap = [];
    const exports = [];
    const remote = [];
    for (const { export: exported, symbol } of pkg.walk({ ...navigation, entryPoint: point, maxDepth: 1 })) {
      const [name] = exported.path;
      if (!validDeclarationName(name)) continue;
      const entry = { name, targets: symbol ? [{ package: id, symbol }] : undefined };
      exports.push(entry);
      if (!symbol) remote.push(client.resolveSummaries(id, exported.target, navigation).then(targets => {
        entry.targets = targets;
      }));
    }
    if (remote.length) await Promise.all(remote);
    for (const { name, targets } of exports) {
      for (const declaration of targets) {
        const { symbol } = declaration;
        const kind = siteKind(symbol.kind);
        if (!kind || !visible(symbol) || symbol.release === "alpha") continue;
        const href = routeFor(name, kind, point.path);
        const file = prefix + `${name}.${kind}.api.json`.toLowerCase();
        if (!files.has(file)) {
          files.set(file, { name, declarations: new Map() });
          sitemap.push({ name, kind, href, entry });
        }
        files.get(file).declarations.set(symbol.id, declaration);
        if (!routes.has(symbol.id) || !entry) {
          routes.set(symbol.id, { displayName: name, packageName, version: id.version, uri: href });
        }
      }
    }
    sitemaps.set(prefix + "sitemap.api.json", sitemap);
  }
  return { pkg, id, files, routes, sitemaps, entries };
}

export function resolveSiteReference({ pkg, routes }, reference, locals) {
  if (!reference) return undefined;
  const override = safeSymbolLink(reference.link_url);
  if (override) return { href: override };
  const direct = routes.get(reference.target);
  if (direct) return direct;
  const symbol = locals?.get(reference.target) ?? pkg.summary(reference.target);
  const parent = routes.get(symbol?.parent);
  if (parent && visible(symbol)) return { ...parent, uri: `${parent.uri}#${encodeURIComponent(symbol.name)}` };
  const kind = siteKind(reference.kind);
  if (reference.package?.name === "discord-api-types" && reference.package.version && reference.path?.length && kind) {
    const route = routeFor(reference.path[0], kind, reference.entry_point?.path ?? "./v10");
    return { href: `https://discord.js.org/docs/packages/discord-api-types/${encodeURIComponent(reference.package.version)}/${route}` };
  }
  const href = safeUrl(reference.url);
  return href ? { href } : undefined;
}
