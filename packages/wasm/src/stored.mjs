import { typeView } from "./type-view.mjs";

// Follow the same edges as Signature::all_references in grain-model. A
// package-qualified link cannot safely be read from the current scope.
function* references(signature) {
  yield* signature.references ?? [];
  for (const link of signature.excerpt_references ?? []) yield link.reference;
  const types = [
    signature.result_type,
    signature.declared_type,
    ...(signature.parameters ?? []).map((p) => p.type),
    ...(signature.generics ?? []).flatMap((p) => [...(p.bounds ?? []), p.default]),
    ...(signature.constraints ?? []),
    ...(signature.heritage ?? []).map((edge) => edge.type),
  ];
  for (const type of types) {
    for (const link of type?.references ?? []) yield link.reference;
  }
}

const maxSymbols = 2048;
function checkSize(count) {
  if (count > maxSymbols) throw RangeError("Type view exceeds 2,048 declarations");
}

export async function storedTypeView(reader, id, { mode, depth, signal } = {}) {
  signal?.throwIfAborted();
  const pkg = await reader.getPackage();
  if (pkg?.language !== "typescript") throw TypeError("Expected a saved TypeScript package");

  // Match the eight-edge WASI walk. Bound each child read before loading
  // bodies and request one extra row so we never render a truncated owner.
  const symbols = new Map();
  const visited = new Set([id]);
  let ids = [id];
  let parents = [];
  for (let level = 0; level <= 8 && (ids.length || parents.length); level++) {
    signal?.throwIfAborted();
    const known = new Set(parents);
    const duplicates = [...symbols.values()].filter((row) => known.has(row.parent)).length;
    const limit = maxSymbols + 1 - symbols.size + duplicates;
    const [targets, children] = await Promise.all([
      ids.length ? reader.getDeclarations(ids, { select: true }) : [],
      parents.length ? reader.getChildren(parents, { select: true, limit }) : [],
    ]);
    checkSize(symbols.size + children.length - duplicates);
    parents = [];
    ids = [];
    for (const row of [...targets, ...children]) {
      if (!row || symbols.has(row.id)) continue;
      symbols.set(row.id, row);
      checkSize(symbols.size);
      if (level === 8) continue;
      if (row.kind === "interface") parents.push(row.id);
      for (const ref of references(row.signature)) {
        if (!ref.target || ref.package || visited.has(ref.target) || symbols.has(ref.target)) continue;
        visited.add(ref.target);
        ids.push(ref.target);
        checkSize(ids.length);
      }
    }
    ids = ids.filter((key) => !symbols.has(key));
  }
  signal?.throwIfAborted();
  const model = { id: pkg.id, language: pkg.language, symbols: [...symbols.values()], exports: [] };
  return typeView({ format_version: 1, packages: [model] }, id, { mode, depth });
}
