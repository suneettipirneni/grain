import { createCrawler } from "../../packages/crawler/src/index.mjs";
import { safeSymbolLink } from "../../packages/model/src/parse.mjs";
import { safeUrl } from "./content.mjs";
import { byKind, createPageProjector, overloads, visible } from "./page.mjs";
import { entrySegments, packageSlug, routeFor, siteEntries, siteKind, validSegment } from "./routes.mjs";

export function projectDocumentation(model, { tag } = {}) {
  const crawler = createCrawler(model);
  const symbols = new Map();
  const owners = new Map();
  const children = new Map();
  const routes = new Map();
  const datasets = [];

  for (const pkg of model.packages) {
    const slug = packageSlug(pkg.id.name);
    if (pkg.id.ecosystem !== "npm" || !validSegment(slug) || !validSegment(pkg.id.version)) continue;
    const dataset = { pkg, slug, version: tag ?? pkg.id.version, entries: siteEntries(pkg) };
    for (const symbol of pkg.symbols) {
      symbols.set(symbol.id, symbol);
      owners.set(symbol.id, dataset);
      if (visible(symbol) && symbol.parent) {
        if (!children.has(symbol.parent)) children.set(symbol.parent, []);
        children.get(symbol.parent).push(symbol);
      }
    }
    datasets.push(dataset);
  }

  function resolve(reference) {
    if (!reference) return undefined;
    const override = safeSymbolLink(reference.link_url);
    if (override) return { href: override };
    let id = reference.target;
    if (!symbols.has(id) && reference.package && reference.path?.length) {
      const owner = datasets.find(({ pkg }) => pkg.id.name === reference.package.name
        && (!reference.package.version || pkg.id.version === reference.package.version));
      const entry = owner?.entries.get(reference.entry_point?.path ?? ".")?.get(reference.path[0])?.[0];
      id = entry?.item.target.target;
    }
    const direct = routes.get(id);
    if (direct) return direct;
    const symbol = symbols.get(id);
    const parent = symbol && routes.get(symbol.parent);
    if (parent && visible(symbol)) return { ...parent, uri: `${parent.uri}#${encodeURIComponent(symbol.name)}` };
    if (visible(symbol)) {
      const owner = owners.get(id);
      const root = symbol.path[0];
      const candidate = symbol.parent && symbols.get(symbol.parent);
      const kind = siteKind(candidate?.kind ?? symbol.kind);
      if (root && kind) {
        return {
          displayName: symbol.name, packageName: owner.slug, version: owner.version,
          uri: routeFor(root, kind) + (symbol.parent ? `#${encodeURIComponent(symbol.name)}` : ""),
        };
      }
    }
    if (reference.package?.name === "discord-api-types" && reference.package.version && reference.path?.length) {
      const kind = siteKind(reference.kind);
      if (kind) return {
        href: `https://discord.js.org/docs/packages/discord-api-types/${encodeURIComponent(reference.package.version)}/${routeFor(reference.path[0], kind, reference.entry_point?.path ?? "./v10")}`,
      };
    }
    const href = safeUrl(reference.url);
    return href ? { href } : undefined;
  }

  const page = createPageProjector({
    ownerOf: id => owners.get(id),
    symbolOf: id => symbols.get(id),
    childrenOf: id => children.get(id),
    resolve,
    resolveType: crawler.resolveType,
    resolveSignature: crawler.resolveSignature,
  });

  const projected = [];
    for (const { pkg, slug, version, entries } of datasets) {
    for (const [point, sites] of entries) {
      const segments = entrySegments(point);
      if (!segments.every(validSegment)) continue;
      const pages = [];
      for (const [name, candidates] of sites) {
        const variants = byKind(candidates, entry => entry.conditions.join(","));
        const selected = variants.get("") ?? [...variants.values()].find(values => values[0].conditions.includes("import")) ?? variants.values().next().value;
        const declarations = selected.map(({ item }) => symbols.get(item.target.target)).filter(visible);
        for (const [kind, matching] of byKind(declarations, declaration => siteKind(declaration.kind))) {
          if (!kind) continue;
          const declarations = [...new Map(matching.map(item => [item.id, item])).values()];
          const uri = routeFor(name, kind, point);
          const target = { displayName: name, packageName: slug, version, uri };
          for (const declaration of declarations) {
            if (!routes.has(declaration.id) || point === ".") routes.set(declaration.id, target);
          }
          pages.push({ name, kind, uri, declarations });
        }
      }
      projected.push({ pkg, slug, version, point, segments, pages });
    }
  }
  return function* artifacts() {
    for (const [slug, versions] of byKind(datasets, dataset => dataset.slug)) {
      const order = new Intl.Collator("en", { numeric: true });
      const values = [...new Set(versions.map(dataset => dataset.version))].sort((a, b) => order.compare(b, a));
      yield [`${slug}/versions.api.json`, values.map(version => ({ version }))];
    }
    for (const { pkg, slug, version, point, segments, pages } of projected) {
      const prefix = `${slug}/${version}.${segments.length ? segments.join(".") + "." : ""}`;
      yield [prefix + "sitemap.api.json", pages.map(({ name, kind, uri }) => ({ kind, name, href: uri, entry: point === "." ? "" : segments.join("/") }))];
      for (const { name, kind, declarations } of pages) {
        yield [prefix + `${name}.${kind}.api.json`.toLowerCase(), overloads(declarations.map(symbol => page(symbol, name)))];
      }
      if (point === ".") {
        const subpaths = projected.filter(entry => entry.pkg === pkg && entry.segments.length).map(entry => ({ entryPoint: entry.segments.join("/") }));
        yield [prefix + "entrypoints.api.json", subpaths];
        const dependencies = new Set();
        for (const symbol of pkg.symbols) {
          for (const reference of symbol.signature.references ?? []) {
            const dependency = reference.package;
            if (dependency?.name.startsWith("@discordjs/") && !dependency.name.includes("api-extractor") && dependency.version) {
              dependencies.add(`${packageSlug(dependency.name)}-${dependency.version}`.replaceAll(".", "-"));
            }
          }
        }
        yield [prefix + "dependencies.api.json", [...dependencies].sort()];
      }
    }
  };
}
