// Each connection reuses one instance. Only scalar tokens cross the Wasm
// boundary. Token equality preserves distinctions like false vs undefined.
export function createExecutor(instantiate) {
  let scan;
  const instance = instantiate(
    {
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
    },
    () => scan,
  );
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
