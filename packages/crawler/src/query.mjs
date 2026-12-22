// These fields are available even when an optional value is absent from a row.
const indexed = new Set([
  "id",
  "name",
  "kind",
  "path",
  "parent",
  "visibility",
  "release",
  "hidden",
  "overload",
]);

function query(plan) {
  return {
    membersOf(path, options) {
      return query({ ...plan, owner: { path, options } });
    },
    where(field, value) {
      return query({ ...plan, filters: [...plan.filters, [field, value]] });
    },
    orderBy(field, direction = "asc") {
      return query({ ...plan, order: { field, direction } });
    },
    limit(count) {
      if (!Number.isSafeInteger(count) || count < 0) throw new RangeError("Invalid query limit");
      return query({ ...plan, count });
    },
    select(...fields) {
      if (!fields.length) throw new TypeError("Select at least one field");
      return { run: (view) => execute(view, plan, fields) };
    },
  };
}

export const symbols = query({ filters: [] });

function rows(view, { owner, filters, order, count }) {
  let source = view.meta.symbols;
  if (owner) {
    const parent = view.resolve(owner.path, owner.options);
    if (!parent) return [];
    source = view.membersOf(parent.id);
  }
  const matches = source.filter((row) => filters.every(([key, value]) => row[key] === value));
  if (order) {
    const { field, direction } = order;
    const sign = direction === "desc" ? -1 : 1;
    matches.sort((a, b) => (a[field] < b[field] ? -sign : a[field] > b[field] ? sign : 0));
  }
  return matches.slice(0, count);
}

function execute(view, plan, fields) {
  const matches = rows(view, plan);
  const needsDetails = fields.some((field) => !indexed.has(field));
  const project = (symbol) => Object.fromEntries(fields.map((field) => [field, symbol[field]]));
  if ("declaration" in view) {
    return matches.map((row) => project(needsDetails ? view.declaration(row.id) : row));
  }
  if (!needsDetails) return Promise.resolve(matches.map(project));
  return Promise.all(matches.map(async (row) => project(await view.symbol(row.id))));
}
