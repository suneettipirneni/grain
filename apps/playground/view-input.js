import { select, Package, Declaration, eq, inArray, ne, Visibility, Release } from "@graindoc/aql";

// Build a bounded model only on expansion. Keep unrelated declaration bodies in SQLite.
export async function viewInput(db, pkg, { path, binding, overload }) {
  const query = db
    .package(pkg.coordinate, pkg.entry)
    .exports.where({ path })
    .select({ declarations: { id: true } });
  const rows = await db.all(query);
  const id = rows[binding]?.declarations[overload]?.id;
  if (!id) throw Error("Choose an available declaration first.");
  const scope = select(Package).where(eq(Package.alias, pkg.key));
  const visible = select(Declaration)
    .from(scope)
    .where(
      eq(Declaration.visibility, Visibility.Public),
      eq(Declaration.release, Release.Public),
      ne(Declaration.hidden, true),
    );
  const symbols = new Map();
  let ids = [id],
    owners = [];
  for (let i = 0; i <= 8 && (ids.length || owners.length); i++) {
    const limit = 2049 - symbols.size;
    const terms = [];
    if (ids.length) terms.push(db.all(visible.where(inArray(Declaration.id, ids)).limit(limit)));
    if (owners.length) terms.push(db.all(visible.where(inArray(Declaration.parent, owners)).limit(limit)));
    const next = new Set();
    owners = [];
    for (const { symbolId, package: source, ...row } of (await Promise.all(terms)).flat()) {
      if (symbols.has(row.id)) continue;
      if (symbols.size >= 2048) throw Error("Expansion exceeds 2,048 declarations. Use a narrower type.");
      symbols.set(row.id, row);
      if (row.kind === "interface") owners.push(row.id);
      for (const link of row.signature.excerpt_references ?? []) {
        const target = link.reference.target;
        if (target) next.add(target);
      }
    }
    ids = [...next].filter((target) => !symbols.has(target));
  }
  const { ecosystem, name, version, language } = pkg;
  return {
    id,
    model: {
      format_version: 1,
      packages: [{ id: { ecosystem, name, version }, language, symbols: [...symbols.values()], exports: [] }],
    },
  };
}
