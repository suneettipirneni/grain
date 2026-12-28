import { packages } from "@graindoc/aql";
import { connect } from "./connection.mjs";
import { execute } from "./execute.mjs";

// A catalog has no default attachment. Unqualified symbol queries cover all releases.
function scoped(side) {
  return side.packages || side.scope ? side : { ...side, scope: packages.plan };
}

function planFor({ plan }) {
  if (!plan.join) return scoped(plan);
  return { ...plan, left: scoped(plan.left), right: scoped(plan.right) };
}

// Both local catalogs and hosted partitions open only the sources used by
// this batch. A join shares one connection across the two sides.
export function catalogDatabase(openSources) {
  async function run(statements, method) {
    const plans = statements.map(planFor);
    const sides = plans.flatMap(plan => plan.join ? [plan.left, plan.right] : [plan]);
    const db = connect();
    try {
      for (const [alias, source] of await openSources(sides)) db.attach(source, alias);
      return await Promise.all(plans.map(plan => db[method]({ plan })));
    } finally {
      db.close();
    }
  }

  return {
    all: async statement => (await run([statement], "all"))[0],
    get: async statement => (await run([statement], "get"))[0],
    batch: statements => run(statements, "get"),
  };
}

export function createDatabase(catalog) {
  const names = [...new Set(catalog.packages)].map((name) => ({ name }));

  return catalogDatabase(async sides => {
    const scopes = new Set(sides.map((side) => (side.packages ? side : side.scope)));

    // Apply only name predicates before discovery. Ordering and limits need real versions.
    const wanted = new Set();
    for (const scope of scopes) {
      const filters = scope.filters.filter((f) => f.column.key === "name");
      for (const row of execute(names, { filters }, Infinity)) wanted.add(row.name);
    }
    const groups = await Promise.all(
      names.filter(({ name }) => wanted.has(name)).map(({ name }) => catalog.releases(name)),
    );
    const releases = groups.flat().map((row) => ({
      language: catalog.language,
      ecosystem: catalog.ecosystem,
      ...row,
    }));

    // Metadata queries need no indexes. Both sides of a join share each opened source.
    const needed = new Set();
    const reads = new Set();
    for (const side of sides) {
      if (!side.packages) reads.add(side.scope);
      else if (side.projection?.some(([, col]) => col.key === "metadata")) reads.add(side);
    }
    for (const scope of reads) {
      for (const row of execute(releases, scope, scope.count ?? Infinity)) needed.add(row);
    }
    return Promise.all(releases.map(async row => [
      row.alias,
      needed.has(row) ? await catalog.load(row) : { identity: row },
    ]));
  });
}
