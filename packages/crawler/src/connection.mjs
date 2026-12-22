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

function candidates(source, owner) {
  if (!owner) return source.meta.symbols;
  const parent = source.resolve(owner.path, owner.options);
  return parent ? source.membersOf(parent.id) : [];
}

export function connect() {
  const sources = new Map();
  let execute,
    closed = false;
  function check() {
    if (closed) throw new Error("AQL connection is closed");
  }
  async function run({ plan }, name = "main", limit = Infinity) {
    check();
    const source = sources.get(name);
    if (!source) throw new Error(`Unknown AQL source: ${name}`);
    execute ??= createExecutor();
    const rows = execute(candidates(source, plan.owner), plan, Math.min(plan.count ?? Infinity, limit));
    const project = (row) =>
      Object.fromEntries(plan.projection.map(([alias, col]) => [alias, row[col.key]]));
    if (plan.projection.every(([, col]) => col.indexed)) return rows.map(project);
    if ("declaration" in source) return rows.map((row) => project(source.declaration(row.id)));
    return Promise.all(rows.map(async (row) => project(await source.symbol(row.id))));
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
