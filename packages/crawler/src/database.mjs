import { packages } from "@graindoc/aql";
import { createConnection } from "./connection.mjs";
import { execute } from "./execute.mjs";

// A catalog has no default attachment. Unqualified symbol queries cover all releases.
function scoped(side) {
  return side.packages || side.scope ? side : { ...side, scope: packages.plan };
}

function planFor({ plan }) {
  if (!plan.join) return scoped(plan);
  return { ...plan, left: scoped(plan.left), right: scoped(plan.right) };
}

export function createDatabase(catalog) {
  const names = [...new Set(catalog.packages)].map((name) => ({ name }));

  async function run(statements, method) {
    const plans = statements.map(planFor);
    const sides = plans.flatMap((p) => (p.join ? [p.left, p.right] : [p]));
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
    for (const scope of new Set(
      sides.map((side) =>
        side.packages && side.projection?.some(([, col]) => col.key === "navigation") ? side : side.scope,
      ),
    )) {
      if (!scope) continue;
      for (const row of execute(releases, scope, scope.count ?? Infinity)) needed.add(row);
    }
    const sources = await Promise.all(
      releases.map((row) => (needed.has(row) ? catalog.load(row) : { identity: row })),
    );
    const db = createConnection(execute);
    try {
      releases.forEach(({ alias }, i) => db.attach(sources[i], alias));
      return await Promise.all(plans.map((plan) => db[method]({ plan })));
    } finally {
      db.close();
    }
  }

  return {
    all: async (statement) => (await run([statement], "all"))[0],
    get: async (statement) => (await run([statement], "get"))[0],
    batch: (statements) => run(statements, "get"),
  };
}
