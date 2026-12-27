import { baseClass, methodKey } from "@graindoc/crawler";

const fields = {
  id: true, parent: true, name: true, path: true, visibility: true, release: true, kind: true, overload: true,
  signature: { text: true }, documentation: { summary: true },
};

// The reference at the start names the base. Later references are type
// arguments. Rust can prefix the name with a higher-ranked lifetime binder.
function baseReference({ type }) {
  const prefix = type.text.match(/^for<[^>]+>\s+/)?.[0] ?? "";
  const start = new TextEncoder().encode(prefix).length;
  return type.references?.find(ref => ref.span?.[0] === start)?.reference;
}

// Read one level per query, with a shared cache for override resolution.
// Keep external edges as links and stop expanding cycles and diamonds.
async function ancestry(owner, readBases) {
  const expanded = new Set([owner.id]);
  const roots = [];
  let level = [{ edges: owner.signature.heritage ?? [], children: roots }];
  for (let depth = 1; level.length && depth <= 3; depth++) {
    const pending = new Map();
    for (const { edges, children } of level) {
      for (const edge of edges) {
        const reference = baseReference(edge);
        const id = !reference?.package && reference?.target;
        if (depth > 1 && id && expanded.has(id)) continue;
        const branch = { edge, reference, children: [] };
        children.push(branch);
        if (!id || depth === 3 || expanded.has(id) || expanded.size >= 16) continue;
        expanded.add(id);
        pending.set(id, branch);
      }
    }
    level = [];
    const parents = await readBases([...pending.keys()]);
    for (const [id, branch] of pending) {
      const edges = parents.get(id)?.signature?.heritage;
      if (edges?.length) level.push({ edges, children: branch.children });
    }
  }
  return roots;
}

// A method may override a grandparent even if the immediate base has no such member.
async function overrides(reader, owner, direct, readBases) {
  const first = baseClass(owner);
  const result = new Map();
  if (!first || !direct.some(row => row.kind === "method")) return result;
  const bases = new Map();
  let id = first;
  while (id && id !== owner.id && !bases.has(id) && bases.size < 32) {
    const base = (await readBases([id])).get(id);
    if (base?.kind !== "class") break;
    bases.set(id, base.name);
    id = baseClass(base);
  }
  if (!bases.size) return result;
  const methods = await reader.getChildren([...bases.keys()], {
    select: { name: true, kind: true, parent: true, signature: { text: true } },
  });
  const names = new Map([...bases.keys()].map(key => [key, new Set()]));
  for (const method of methods) {
    if (method.kind === "method") names.get(method.parent)?.add(methodKey(method));
  }
  for (const [key, methods] of names) {
    for (const name of methods) if (!result.has(name)) result.set(name, bases.get(key));
  }
  return result;
}

export async function readMembers(reader, owner) {
  const bases = new Map();
  async function readBases(ids) {
    const missing = ids.filter(id => !bases.has(id));
    if (missing.length) {
      const rows = await reader.getDeclarations(missing, {
        select: { name: true, kind: true, signature: { heritage: true } },
      });
      missing.forEach((id, index) => bases.set(id, rows[index]));
    }
    return bases;
  }
  const inherited = new Map();
  for (const { target, signature } of owner.inherited_members ?? []) {
    if (target.target && !target.package) inherited.set(target.target, signature);
  }
  const [direct, parents, tree] = await Promise.all([
    reader.getChildren(owner.id, { select: fields }),
    inherited.size ? reader.getDeclarations([...inherited.keys()], { select: fields }) : [],
    ancestry(owner, readBases),
  ]);
  const origins = await overrides(reader, owner, direct, readBases);
  const members = direct.map(row => {
    const overrides = row.kind === "method" && origins.get(methodKey(row));
    return overrides ? { ...row, overrides } : row;
  });
  const seen = new Set(direct.map(row => row.id));
  for (const row of parents) {
    if (!row || seen.has(row.id)) continue;
    const signature = inherited.get(row.id) ?? row.signature;
    members.push({ ...row, signature: { text: signature.text }, inherited: true });
  }
  return { members, ancestry: tree };
}
