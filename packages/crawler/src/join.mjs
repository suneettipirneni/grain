// Keys come from the original index, independent of each input's projection.
// Tuple encoding preserves path segments, scalar types and missing overloads.
export function joinInput(row, pkg, keys, load) {
  const values = keys.map((column) => (column.package ? pkg : row)[column.key]);
  const key = values.length === 1 && !Array.isArray(values[0]) ? values[0] : JSON.stringify(values);
  let result;
  return { key, read: () => (result ??= load()) };
}

export async function hashJoin(left, right, outer, limit) {
  const index = new Map();
  for (const row of right) {
    const bucket = index.get(row.key);
    if (bucket) bucket.push(row);
    else index.set(row.key, [row]);
  }
  const pairs = [];
  for (const row of left) {
    const matches = index.get(row.key);
    if (!matches && !outer) continue;
    for (const match of matches ?? [null]) {
      pairs.push(Promise.all([row.read(), match && match.read()]));
      if (pairs.length === limit) return materialize(pairs);
    }
  }
  return materialize(pairs);
}

async function materialize(pairs) {
  return (await Promise.all(pairs)).map(([left, right]) => ({ left, right }));
}
