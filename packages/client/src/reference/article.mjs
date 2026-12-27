import { readMembers } from "./members.mjs";
import { declarationId, select, selection } from "./selection.mjs";

const preview = { id: true, name: true, kind: true, signature: { text: true }, source: { start: true } };

export const previewPageSize = 48;

export function previews(reader, ids) {
  if (!Array.isArray(ids) || ids.length > previewPageSize) throw new TypeError("Expected up to 48 declaration IDs");
  return reader.getDeclarations(ids.map(declarationId), { select: preview });
}

async function links(reader, declaration, members) {
  const ids = new Set(members.map(row => row.id));
  function add(reference) {
    if (reference?.target && !reference.package) ids.add(reference.target);
  }
  for (const item of declaration.signature.excerpt_references ?? []) add(item.reference);
  for (const ref of declaration.signature.references ?? []) add(ref);
  for (const link of declaration.documentation.links ?? []) if (!link.private) add(link.reference);
  for (const event of declaration.events ?? []) add(event.target);
  if (!ids.size) return {};
  const paths = new Map();
  for (const { path, declarations, entryPoint, conditions } of await reader.getExportPaths([...ids])) {
    for (const { id } of declarations) {
      if (!paths.has(id)) paths.set(id, { path, id, entryPoint: { path: entryPoint, conditions } });
    }
  }
  return Object.fromEntries(paths);
}

export async function getArticle(reader, input) {
  const query = selection(input);
  let { path } = query;
  let declaration, choices;
  if (path.length) {
    let routes = await reader.findExports(path);
    if (!routes.length && path[0] !== "export=") {
      path = ["export=", ...path];
      routes = await reader.findExports(path);
    }
    const match = select(routes.flatMap(row => row.declarations), query);
    if (!match || match.status === "ambiguous") return match;
    declaration = await reader.getDeclaration(match.selected.id);
    choices = match.choices;
  } else {
    declaration = await reader.getDeclaration(query.id);
    if (!declaration || !select([declaration], query)) return;
    choices = [];
  }
  if (!declaration) return;
  const { members, ancestry } = await readMembers(reader, declaration);
  return { status: "found", path, declaration, choices, members, ancestry, links: await links(reader, declaration, members) };
}
