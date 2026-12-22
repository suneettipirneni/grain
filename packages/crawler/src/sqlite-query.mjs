import { symbols } from "./query.mjs";

// Compile only known summary columns. AQL aliases are applied by the connection
// after reading the result, so neither aliases nor values become SQL syntax.
function validate(key, indexed) {
  if (typeof key !== "string" || !Object.hasOwn(symbols, key) || symbols[key].indexed !== indexed) {
    throw new TypeError("Invalid SQLite symbol column");
  }
}

function column(key) {
  validate(key, true);
  return "s." + key;
}

function projection(plan) {
  const fields = new Set();
  const json = new Set();
  // Fetch a whole declaration once for wide selections. The summary can
  // normalize a missing "hidden" flag to false, so use the original value
  // when projecting that flag alongside declaration fields.
  const columns = plan.entity ? [] : plan.projection.map(([, col]) => col).filter((col) => !col.package);
  const details = columns.filter((col) => !col.indexed);
  const whole =
    plan.entity || details.length > 1 || (details.length && columns.some((col) => col.key === "hidden"));
  if (whole) fields.add("d.body");
  else
    for (const { key, indexed } of columns) {
      if (indexed) fields.add(column(key));
      else {
        validate(key, false);
        fields.add(`d.body -> '$.${key}' AS "${key}"`);
        json.add(key);
      }
    }
  return { fields, json, details: whole || details.length > 0 };
}

function compile(db, plan, sortKey) {
  const where = [],
    values = [];
  if (plan.owner) where.push("s.parent = ?");
  for (const {
    column: { key },
    negate,
    value,
  } of plan.filters) {
    where.push(column(key) + (negate ? " IS NOT ?" : " IS ?"));
    values.push(typeof value === "boolean" ? Number(value) : (value ?? null));
  }

  const { fields, json, details } = projection(plan);
  let order = "s.pos";
  if (plan.order) {
    const key = column(plan.order.column.key);
    // Cross-file merging still needs the sort key, even if it isn't projected.
    fields.add(key);
    order = sortKey(plan.order.column.key) + (plan.order.direction === -1 ? " DESC, " : " ASC, ") + order;
  }
  if (!fields.size) fields.add("s.pos");
  const sql = [
    "SELECT " + [...fields].join(", ") + " FROM symbols s",
    details ? "JOIN declarations d ON d.pos=s.pos" : "",
    where.length ? "WHERE " + where.join(" AND ") : "",
    "ORDER BY " + order + " LIMIT ?",
  ].join(" ");
  return { statement: db.prepare(sql), values, json };
}

export function sqliteQuery(db, ownerId, utf16) {
  const plans = new WeakMap();
  // SQLite BINARY sorts UTF-8, JS compares UTF-16 code units. These differ
  // only for supplementary characters relative to high BMP characters.
  // Older snapshots have no sort metadata. Use the conservative key there.
  const exceptional = new Set(utf16 ? JSON.parse(utf16) : ["id", "name", "parent", "kind"]);
  if (exceptional.size) {
    db.function("utf16_key", { deterministic: true }, (text) =>
      text == null ? null : Buffer.from(text, "utf16le").swap16(),
    );
  }
  function sortKey(key) {
    return exceptional.has(key) ? "utf16_key(" + column(key) + ")" : column(key);
  }
  return function query(plan, limit) {
    if (!limit) return [];
    const parent = plan.owner && ownerId(plan.owner);
    if (plan.owner && parent === undefined) return [];
    if (!plans.has(plan)) plans.set(plan, compile(db, plan, sortKey));
    const { statement, values, json } = plans.get(plan);
    const args = plan.owner ? [parent, ...values] : values;
    const rows = statement.all(...args, limit === Infinity ? -1 : limit);
    for (const row of rows) {
      for (const key of json) row[key] = row[key] === null ? undefined : JSON.parse(row[key]);
      if (row.path != null) row.path = JSON.parse(row.path);
      if (row.parent === null) row.parent = undefined;
      if (row.overload === null) row.overload = undefined;
      if ("hidden" in row) row.hidden = row.hidden === null ? undefined : Boolean(row.hidden);
    }
    return rows;
  };
}
