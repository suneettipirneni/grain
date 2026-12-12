import { createGrainServerClient } from "../../packages/client/src/server.mjs";
import { indexPackage } from "./navigation.mjs";
import { createPageProjector, overloads, visible } from "./page.mjs";
import { declarationFileName, packageSlug, validSegment } from "./routes.mjs";
import { declarationLinks } from "./signature-references.mjs";

const coordinate = ({ ecosystem, name, version }) => `${ecosystem}:${name}@${version}`;
const versions = new Intl.Collator("en", { numeric: true });
const docFile = /^[a-z0-9][a-z0-9._$+-]*\.api\.json$/i;

export function createDiscordDocsClient(baseUrl, { sourceBase, ...options } = {}) {
  const client = createGrainServerClient(baseUrl, options);
  const indexes = new Map();
  const pages = new Map();

  function openFull(id) {
    const key = coordinate(id);
    if (!indexes.has(key)) {
      const index = client.openPackage(id).then(pkg => indexPackage(client, pkg));
      indexes.set(key, index);
      index.catch(() => indexes.delete(key));
    }
    return indexes.get(key);
  }

  function open(id, path) {
    const packageKey = coordinate(id);
    if (indexes.has(packageKey)) return indexes.get(packageKey);
    const key = JSON.stringify([packageKey, path]);
    if (!indexes.has(key)) {
      const pending = path ? client.openRoute(id, path) : client.openOverview(id);
      const index = pending.then(view => view?.scoped ? indexPackage(client, view.package) : openFull(id));
      indexes.set(key, index);
      index.catch(() => indexes.delete(key));
    }
    return indexes.get(key);
  }

  async function getNode(index, item) {
    const roots = (await Promise.all([...item.declarations.values()].map(async declaration => {
      const pkg = coordinate(declaration.package) === coordinate(index.pkg.meta.id)
        ? index.pkg : await client.openPackage(declaration.package);
      const symbol = await pkg.symbol(declaration.symbol.id);
      return symbol && { pkg, symbol };
    }))).filter(Boolean);
    if (!roots.length) return undefined;
    const owners = new Map();
    const locals = new Map();
    const children = new Map();
    const targets = new Map();
    for (const { pkg, symbol } of roots) {
      owners.set(symbol.id, pkg.meta);
      const members = pkg.members(symbol.id).filter(visible);
      children.set(symbol.id, members);
      for (const member of members) {
        locals.set(member.id, member);
        owners.set(member.id, pkg.meta);
        targets.set(member.id, pkg.symbol(member.id));
      }
      for (const edge of [...(symbol.inherited_members ?? []), ...(symbol.events ?? [])]) {
        const target = edge.target?.target;
        if (!target || targets.has(target)) continue;
        if (pkg.summary(target)) {
          owners.set(target, pkg.meta);
          targets.set(target, pkg.symbol(target));
        } else {
          targets.set(target, client.resolve(pkg.meta.id, edge.target));
        }
      }
    }
    const loaded = new Map(await Promise.all([...targets].map(async ([id, pending]) => [id, await pending])));
    const declarations = [...roots.map(({ symbol }) => symbol), ...loaded.values()].filter(Boolean);
    const resolve = await declarationLinks(client, index, declarations, owners, locals);
    const page = createPageProjector({
      ownerOf: id => {
        const pkg = owners.get(id);
        return pkg && { pkg, version: pkg.id.version };
      },
      symbolOf: id => loaded.get(id),
      childrenOf: id => children.get(id)?.map(member => loaded.get(member.id)).filter(Boolean),
      resolveType: index.pkg.resolveType,
      resolveSignature: index.pkg.resolveSignature,
      resolve,
      sourceBase: id => owners.get(id) === index.pkg.meta ? sourceBase : undefined,
    });
    return overloads(roots.map(({ symbol }) => page(symbol, item.name)));
  }

  function node(index, item) {
    const cached = pages.get(item);
    if (cached) {
      pages.delete(item);
      pages.set(item, cached);
      return cached;
    }
    const pending = getNode(index, item);
    pages.set(item, pending);
    if (pages.size > 128) pages.delete(pages.keys().next().value);
    pending.catch(() => {
      if (pages.get(item) === pending) pages.delete(item);
    });
    return pending;
  }

  return {
    async *files() {
      const versions = new Set();
      for (const id of await client.packages()) {
        const slug = packageSlug(id.name);
        if (id.ecosystem !== "npm" || !validSegment(slug) || !validSegment(id.version)) continue;
        if (!versions.has(slug)) {
          versions.add(slug);
          yield { slug, file: "versions.api.json" };
        }
        const index = await open(id);
        for (const suffix of ["entrypoints.api.json", "dependencies.api.json", ...index.sitemaps.keys(), ...index.files.keys()]) {
          const file = `${id.version}.${suffix}`;
          if (docFile.test(file)) yield { slug, file };
        }
      }
    },
    async read(slug, file) {
      const packages = (await client.packages()).filter(id => id.ecosystem === "npm" && packageSlug(id.name) === slug);
      if (file === "versions.api.json" && packages.length) {
        return packages.sort((a, b) => versions.compare(b.version, a.version)).map(({ version }) => ({ version }));
      }
      const id = packages.find(id => file.startsWith(id.version + "."));
      if (!id) return undefined;
      const suffix = file.slice(id.version.length + 1);
      const declaration = declarationFileName(suffix);
      if (declaration) void client.prefetch(id, [declaration]).catch(() => {});
      const index = await open(id, declaration && [declaration]);
      if (suffix === "entrypoints.api.json") return index.entries.filter(Boolean).map(entryPoint => ({ entryPoint }));
      if (suffix === "dependencies.api.json") {
        return [...new Set(index.pkg.meta.exports.map(entry => entry.target.package?.name).filter(Boolean))].map(packageSlug);
      }
      if (index.sitemaps.has(suffix)) return index.sitemaps.get(suffix);
      const item = index.files.get(suffix);
      return item && node(index, item);
    },
  };
}
