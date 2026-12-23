export function execute(rows, { filters, order }, limit) {
  const matches = [];
  if (!limit) return matches;
  outer: for (const row of rows) {
    for (const filter of filters) {
      const value = row[filter.column.key];
      const equal = filter.inArray
        ? filter.value.includes(value)
        : Array.isArray(filter.value)
          ? value.length === filter.value.length && value.every((part, i) => part === filter.value[i])
          : value === filter.value;
      if (filter.negate ? equal : !equal) continue outer;
    }
    matches.push(row);
    if (!order && matches.length === limit) break;
  }
  if (order) {
    const {
      column: { key },
      direction,
    } = order;
    // Stable ties preserve declaration order across packages.
    matches.sort((a, b) => {
      const x = a[key],
        y = b[key];
      if (x === y) return 0;
      if (x == null) return -direction;
      if (y == null) return direction;
      return x < y ? -direction : direction;
    });
    if (matches.length > limit) matches.length = limit;
  }
  return matches;
}
