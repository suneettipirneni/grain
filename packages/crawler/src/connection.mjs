import { moduleForQuery } from "#aql-module";

// Each connection reuses one instance. Only scalar tokens cross the Wasm
// boundary. Token equality preserves distinctions like false vs undefined.
function createExecutor() {
  let scan;
  const instance = new WebAssembly.Instance(moduleForQuery(), {
    aql: {
      expected: (col) => scan.token(scan.filters[col].value),
      negated: (col) => Number(scan.filters[col].negate),
      value: (row, col) => scan.token(scan.rows[row][scan.filters[col].column.key]),
      compare(a, b) {
        const left = scan.rows[a][scan.sort],
          right = scan.rows[b][scan.sort];
        if (left === right) return 0;
        if (left == null) return -1;
        if (right == null) return 1;
        return left < right ? -1 : 1;
      },
      emit: (row) => scan.matches.push(scan.rows[row]),
    },
  });
  return (rows, { filters, order }, limit) => {
    const tokens = new Map();
    const matches = [];
    if (scan) throw new Error("Nested AQL scan");
    scan = {
      rows,
      filters,
      sort: order?.column.key,
      matches,
      token(value) {
        if (!tokens.has(value)) tokens.set(value, tokens.size);
        return tokens.get(value);
      },
    };
    try {
      instance.exports.execute(
        rows.length,
        filters.length,
        order?.direction ?? 0,
        Math.min(rows.length, limit),
      );
      return matches;
    } finally {
      scan = undefined;
    }
  };
}

function candidates(source, { owner, filters }) {
  if (source.candidates) return source.candidates(owner, filters);
  if (!owner) return source.meta.symbols;
  const parent = source.resolve(owner.path, owner.options);
  return parent ? source.membersOf(parent.id) : [];
}

function identity(source, alias) {
  const info = source.identity ?? { ...source.meta.id, language: source.meta.language };
  return { ...info, alias };
}

function project(plan, row, pkg) {
  if (plan.entity) return { ...row, package: pkg };
  return Object.fromEntries(
    plan.projection.map(([alias, col]) => [alias, (col.package ? pkg : row)[col.key]]),
  );
}

function read(source, row, plan, pkg, details) {
  if (!details) return project(plan, row, pkg);
  if (source.readRow) return project(plan, source.readRow(row), pkg);
  if (source.declaration) return project(plan, source.declaration(row.id), pkg);
  return source.symbol(row.id).then((symbol) => project(plan, symbol, pkg));
}

export function connect() {
  const sources = new Map();
  let execute,
    closed = false;
  function check() {
    if (closed) throw new Error("AQL connection is closed");
  }
  function catalog(plan, name, limit) {
    const rows = [];
    for (const [alias, source] of sources) {
      if (name !== undefined && name !== alias) continue;
      rows.push(identity(source, alias));
    }
    return execute(rows, plan, Math.min(plan.count ?? Infinity, limit));
  }

  async function run({ plan }, name, limit = Infinity) {
    check();
    if (name !== undefined && !sources.has(name)) throw new Error(`Unknown AQL source: ${name}`);
    execute ??= createExecutor();
    if (plan.packages) return catalog(plan, name, limit).map((row) => project(plan, row, row));

    const count = Math.min(plan.count ?? Infinity, limit);
    const details = plan.entity || plan.projection.some(([, col]) => !col.indexed);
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
        const rows = execute(candidates(source, plan), plan, remaining);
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
    const rows = execute(candidates(source, plan), plan, count);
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
    all: (query, name) => run(query, name),
    async get(query, name) {
      return (await run(query, name, 1))[0];
    },
    close() {
      closed = true;
      sources.clear();
      execute = undefined;
    },
  };
}
