import { execute } from "./execute.mjs";
import { tableRows } from "./relations.mjs";
import { hashJoin, joinInput } from "./join.mjs";

function candidates(source, { owner, filters }) {
  if (source.candidates) return source.candidates(owner, filters);
  if (!owner) {
    const id = filters.find((f) => f.column.key === "id" && !f.negate && !f.inArray);
    if (!id || !source.summary) return source.meta.symbols;
    const row = source.summary(id.value);
    return row ? [row] : [];
  }
  const parent = source.resolve(owner.path, owner.options);
  return parent ? source.membersOf(parent.id) : [];
}

function identity(source, alias) {
  const info = source.identity ?? { ...source.meta.id, language: source.meta.language };
  const row = { ...info, alias };
  if (source.metadata) Object.defineProperty(row, "metadata", { value:source.metadata });
  return row;
}

function project(plan, row, pkg) {
  if (plan.entity) {
    if (plan.table) {
      const { pos, ...fields } = row;
      return { ...fields, package: pkg };
    }
    return { ...row, package: pkg };
  }
  return Object.fromEntries(
    plan.projection.map(([alias, col]) => [alias, (col.package ? pkg : row)[col.key]]),
  );
}

function read(source, row, plan, pkg, details) {
  if (plan.joinKeys) {
    return joinInput(row, pkg, plan.joinKeys, () => materialize(source, row, plan, pkg, details));
  }
  return materialize(source, row, plan, pkg, details);
}

function materialize(source, row, plan, pkg, details) {
  if (!details) return project(plan, row, pkg);
  const finish = (body) =>
    project(plan, plan.table === "declarations" ? { ...body, symbolId: row.symbolId } : body, pkg);
  if (source.readRow) return finish(source.readRow(row));
  if (source.declaration) return finish(source.declaration(row.id));
  return source.symbol(row.id).then(finish);
}

export function connect() {
  const sources = new Map();
  let closed = false;
  function check() {
    if (closed) throw new Error("AQL connection is closed");
  }
  function selectRows(source, plan, count) {
    if (plan.table && source.meta) return execute(tableRows(source, plan), plan, count);
    if (plan.table && source.tableQuery) return source.tableQuery(plan, count);
    if (source.query) return source.query(plan, count);
    return execute(candidates(source, plan), plan, count);
  }
  function catalog(plan, name, limit) {
    const rows = [];
    for (const [alias, source] of sources) {
      if (name !== undefined && name !== alias) continue;
      rows.push(identity(source, alias));
    }
    return execute(rows, plan, Math.min(plan.count ?? Infinity, limit));
  }

  function singleSource(side, name) {
    if (side.packages || side.joinKeys.some((key) => key.package)) return;
    if (!side.scope) return name ?? "main";
    const matches = catalog(side.scope, name, 2);
    if (matches.length === 1) return matches[0].alias;
  }

  function nativeJoin(plan, name, count) {
    const alias = singleSource(plan.left, name);
    if (alias === undefined || alias !== singleSource(plan.right, name)) return;
    const source = sources.get(alias);
    if (!source?.join) return;
    const pkg = identity(source, alias);
    return source.join(plan, count).map(([left, right]) => ({
      left: project(plan.left, source.readRow(left), pkg),
      right: right && project(plan.right, source.readRow(right), pkg),
    }));
  }

  async function run(plan, name, limit = Infinity) {
    check();
    if (name !== undefined && !sources.has(name)) throw new Error(`Unknown AQL source: ${name}`);
    const count = Math.min(plan.count ?? Infinity, limit);
    if (plan.join) {
      if (!count) return [];
      const native = nativeJoin(plan, name, count);
      if (native) return native;
      const left = await run(plan.left, name);
      if (!left.length) return [];
      let right = plan.right;
      const [column] = right.joinKeys;
      // A single matching export or binding can probe the foreign key directly.
      // Applying the predicate before a LIMIT would change which rows survive.
      if (
        left.length === 1 &&
        right.joinKeys.length === 1 &&
        right.count == null &&
        right.table &&
        !column.package &&
        (column.key === "symbolId" || column.key === "id")
      ) {
        right = { ...right, filters: [...right.filters, { column, value: left[0].key }] };
      }
      return hashJoin(left, await run(right, name), plan.outer, count);
    }
    if (plan.packages) return catalog(plan, name, limit).map((row) => read(null, row, plan, row, false));
    const details = plan.entity
      ? !plan.table || plan.table === "declarations"
      : plan.projection.some(([, col]) => !col.indexed);
    const selected = plan.scope && catalog(plan.scope, name, Infinity);
    if (selected?.length === 0) return [];
    if (selected?.length > 1) {
      // Filter before merging so a selective search never copies the entire
      // catalog. In an unordered scan later packages cannot displace a match.
      const hits = [];
      for (const pkg of selected) {
        if (!plan.order && hits.length === count) break;
        const source = sources.get(pkg.alias);
        const remaining = plan.order ? count : count - hits.length;
        const rows = await selectRows(source, plan, remaining);
        for (const row of rows) hits.push({ ...row, pkg });
      }
      // The first N per package contain the global top N, including stable ties.
      const matches = plan.order ? execute(hits, { filters: [], order: plan.order }, count) : hits;
      return Promise.all(
        matches.map((row) => read(sources.get(row.pkg.alias), row, plan, row.pkg, details)),
      );
    }
    const alias = selected?.[0].alias ?? name ?? "main";
    const source = sources.get(alias);
    if (!source) throw new Error(`Unknown AQL source: ${alias}`);
    const pkg = selected?.[0] ?? identity(source, alias);
    const rows = await selectRows(source, plan, count);
    const result = rows.map((row) => read(source, row, plan, pkg, details));
    return details && source.symbol ? Promise.all(result) : result;
  }
  return {
    attach(source, name = "main") {
      check();
      if (sources.has(name)) throw new Error(`Already attached: ${name}`);
      sources.set(name, source);
    },
    detach(name = "main") {
      check();
      sources.delete(name);
    },
    all: (query, name) => run(query.plan, name),
    async get(query, name) {
      return (await run(query.plan, name, 1))[0];
    },
    close() {
      closed = true;
      sources.clear();
    },
  };
}
