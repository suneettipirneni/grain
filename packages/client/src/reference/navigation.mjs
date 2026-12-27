import { createPackageView } from "@graindoc/crawler";
import { selection, select } from "./selection.mjs";

// AQL exports name bindings, not individual declarations. Expand aliases
// in export order once per index, with no declaration reads during navigation.
export function packageView(index, { article, getDeclaration } = {}) {
  const { pkg, language, declarations, exports } = index;
  const { metadata, ...id } = pkg;
  const bindings = Map.groupBy(declarations, row => row.symbolId);
  const meta = {
    id, language, symbols: declarations,
    exports: exports.flatMap(({ path, entryPoint, conditions, symbolId, release }) =>
      (bindings.get(symbolId) ?? []).map(row => ({
        path, release, entry_point: { path: entryPoint, conditions }, target: { target: row.id },
      }))),
    extensions: metadata && {
      "grain.npm": metadata,
      registry: { entry_points: metadata.points, declarations: metadata.declarations, simplified: metadata.simplified },
    },
  };
  const current = article?.status === "found" ? article.declaration : undefined;
  const view = createPackageView(meta, key => current?.id === key ? current : getDeclaration?.(key));

  function lookup(path, options = { entryPoint: index.entryPoint }) {
    const rows = view.lookup(path, options);
    return rows.length || path[0] === "export=" ? rows : view.lookup(["export=", ...path], options);
  }

  function find(input, options) {
    const query = selection(input);
    const rows = query.path.length ? lookup(query.path, options).map(row => row.symbol) : [view.summary(query.id)];
    return select(rows.filter(Boolean), query);
  }

  return { ...view, lookup, find,
    ancestry: article?.status === "found" ? article.ancestry : [],
    memberSummaries: new Map(article?.status === "found" ? article.members.map(item => [item.id, item]) : []),
  };
}
