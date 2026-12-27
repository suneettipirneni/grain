import { getArticle, previews } from "./reference/article.mjs";
export { previewPageSize } from "./reference/article.mjs";
export { packageView } from "./reference/navigation.mjs";
import { packageCoordinate } from "@graindoc/model";

const summary = {
  id: true,
  symbolId: true,
  name: true,
  path: true,
  parent: true,
  kind: true,
  visibility: true,
  release: true,
  overload: true,
};
const route = { symbolId: true, path: true, entryPoint: true, conditions: true, release: true };

export function packageReader(db, pkg, { entryPoint, minimumRelease = "public" } = {}) {
  const spec = typeof pkg === "string" ? pkg : packageCoordinate(pkg);
  const api = db.package(spec, entryPoint ?? { allEntries: true });
  const policy = minimumRelease === "public" ? {} : { minimumRelease };

  async function getPackage() {
    const rows = await db.all(api.select({ id: true, language: true, entries: true, metadata: true }));
    if (rows.length > 1) throw Error("Multiple saved packages match. Specify an entry point and conditions.");
    return rows[0];
  }

  // Only the index enumerates a package. Keep bodies out of navigation and
  // report the entries actually saved, even if metadata advertises more.
  async function getPackageIndex() {
    const info = await getPackage();
    if (!info) return;
    const [exports, declarations] = await Promise.all([
      db.all(api.exports.where({ minimumRelease }).select(route)),
      db.all(api.declarations.where({ minimumRelease }).select(summary)),
    ]);
    return {
      pkg: { ...info.id, metadata: info.metadata },
      language: info.language,
      entries: info.entries,
      ...(entryPoint && (typeof entryPoint === "string" || "path" in entryPoint)
        ? { entryPoint: typeof entryPoint === "string" ? { path: entryPoint } : entryPoint }
        : {}),
      exports,
      declarations,
    };
  }

  // Including internal declarations for previews must not widen public links.
  function findExports(path) {
    return db.all(
      api.exports.where({ path }).select({
        ...route,
        declarations: { id: true, symbolId: true, kind: true, overload: true },
      }),
    );
  }

  function getExportPaths(ids) {
    return db.all(api.exports.where({ ids }).select({ ...route, declarations: { id: true } }));
  }

  async function getDeclaration(id) {
    const [row] = await getDeclarations([id], { select: true });
    return row ?? undefined;
  }

  function readDeclarations(filter, select) {
    const query = api.declarations.where(filter);
    return db.all(select === true ? query.select() : query.select(select));
  }

  function getDeclarations(ids, { select = summary } = {}) {
    return readDeclarations({ ids, ...policy }, select);
  }

  function getChildren(parent, { limit, select = summary } = {}) {
    const filter = { parent, ...policy };
    if (limit !== undefined) filter.limit = limit;
    return readDeclarations(filter, select);
  }

  // Only follow resolved local IDs. Leave spelling, spans and external
  // package links in the original signature for the renderer.
  async function getSignatureTargets(signature) {
    const ids = new Set();
    function add(ref) {
      if (ref.target && !ref.package) ids.add(ref.target);
    }
    for (const { reference } of signature.excerpt_references ?? []) add(reference);
    for (const reference of signature.references ?? []) add(reference);
    if (!ids.size) return [];
    const targets = await getDeclarations([...ids]);
    return targets.filter((row) => row !== null);
  }

  async function getAncestors(id, { maxDepth = 32 } = {}) {
    if (!Number.isSafeInteger(maxDepth) || maxDepth < 0) throw TypeError("Expected a nonnegative maxDepth");
    if (maxDepth === 0) return [];
    const [owner] = await getDeclarations([id], { select: { parent: true } });
    const ancestors = [];
    const seen = new Set([id]);
    let parent = owner?.parent;
    while (parent && !seen.has(parent) && ancestors.length < maxDepth) {
      seen.add(parent);
      const [row] = await getDeclarations([parent]);
      if (!row) break;
      ancestors.push(row);
      parent = row.parent;
    }
    return ancestors;
  }

  const reader = {
    getArticle: input => getArticle(reader, input),
    getPreviews: ids => previews(reader, ids),
    getPackage,
    getPackageIndex,
    findExports,
    getExportPaths,
    getDeclaration,
    getDeclarations,
    getChildren,
    getSignatureTargets,
    getAncestors,
  };
  return reader;
}
