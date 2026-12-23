import { symbols, Symbol as Binding, Export } from "./query.mjs";

// Compile only known summary columns. AQL aliases are applied by the connection
// after reading the result, so neither aliases nor values become SQL syntax.
function validate(key, indexed) {
  if (indexed && ["symbolId", "parentId", "entryPoint", "conditions"].includes(key)) return;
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
  if (plan.entity && (plan.table === "bindings" || plan.table === "exports")) {
    const table = plan.table === "bindings" ? Binding : Export;
    for (const key of Object.keys(table)) fields.add(column(key));
    return { fields, json: new Set(), details: false };
  }
  const json = new Set();
  // Fetch a whole declaration once for wide selections. The summary can
  // normalize a missing "hidden" flag to false, so use the original value
  // when projecting that flag alongside declaration fields.
  const columns = plan.entity ? [] : plan.projection.map(([, col]) => col).filter((col) => !col.package);
  const details = columns.filter((col) => !col.indexed);
  const whole =
    plan.entity || details.length > 1 || (details.length && columns.some((col) => col.key === "hidden"));
  if (whole) {
    fields.add("d.body");
    if (plan.table === "declarations") fields.add("s.symbolId");
  } else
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

function compile(plan, sortKey, snapshot) {
  const where = [],
    values = [];
  if (plan.owner) where.push("s.parent = ?");
  if (snapshot !== undefined) {
    where.push("s.snapshot = ?");
    values.push(snapshot);
  }
  for (const {
    column: { key },
    negate,
    value,
    inArray,
  } of plan.filters) {
    if (inArray) {
      where.push(column(key) + " IN (SELECT value FROM json_each(?))");
      values.push(JSON.stringify(value));
      continue;
    }
    where.push(column(key) + (negate ? " IS NOT ?" : " IS ?"));
    values.push(
      Array.isArray(value)
        ? JSON.stringify(value)
        : typeof value === "boolean"
          ? Number(value)
          : (value ?? null),
    );
  }

  const { fields, json, details } = projection(plan);
  for (const key of plan.joinKeys ?? []) if (!key.package) fields.add(column(key.key));
  let order = "s.pos";
  if (plan.order) {
    const key = column(plan.order.column.key);
    // Cross-file merging still needs the sort key, even if it isn't projected.
    fields.add(key);
    order = sortKey(plan.order.column.key) + (plan.order.direction === -1 ? " DESC, " : " ASC, ") + order;
  }
  if (plan.joinKeys || !fields.size) fields.add("s.pos");
  const table =
    plan.table === "bindings" ? "bindings" : plan.table === "exports" ? "api_exports" : "symbols";
  const sql = [
    "SELECT " +
      [...fields].join(", ") +
      " FROM " +
      (snapshot === undefined ? table : "aql_" + table) +
      " s",
    details
      ? snapshot === undefined
        ? "JOIN declarations d ON d.pos=s.pos"
        : "JOIN symbols d ON d.release=s.snapshot AND d.id=s.id"
      : "",
    where.length ? "WHERE " + where.join(" AND ") : "",
    "ORDER BY " + order + " LIMIT ?",
  ].join(" ");
  return { sql, values, json, order, width: fields.size };
}

export function sqliteQuery(db, ownerId, utf16) {
  const plans = new WeakMap();
  const relational = !!db.prepare("SELECT 1 FROM sqlite_master WHERE name='bindings'").get();
  function check(plan) {
    if (plan.table && !relational)
      throw Error("Rebuild this snapshot with writeSQLite to query relational tables");
  }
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
  function query(plan, limit) {
    if (!limit) return [];
    check(plan);
    const parent = plan.owner && ownerId(plan.owner);
    if (plan.owner && parent === undefined) return [];
    if (!plans.has(plan)) {
      const input = compile(plan, sortKey);
      plans.set(plan, { ...input, statement: db.prepare(input.sql) });
    }
    const { statement, values, json } = plans.get(plan);
    const args = plan.owner ? [parent, ...values] : values;
    const rows = statement.all(...args, limit === Infinity ? -1 : limit);
    for (const row of rows) decode(row, json);
    return rows;
  }

  function join(plan, limit) {
    check(plan.left);
    check(plan.right);
    if (!plans.has(plan)) plans.set(plan, compileJoin(db, plan, sortKey, ownerId));
    const { statement, args, split } = plans.get(plan);
    return statement.all(...args, limit === Infinity ? -1 : limit).map(split);
  }
  return { query, join };
}

function decode(row, json) {
  for (const key of json) row[key] = row[key] === null ? undefined : JSON.parse(row[key]);
  if (row.path != null) row.path = JSON.parse(row.path);
  if (row.conditions != null) row.conditions = JSON.parse(row.conditions);
  if (row.parentId === null) row.parentId = undefined;
  if (row.parent === null) row.parent = undefined;
  if (row.overload === null) row.overload = undefined;
  if ("hidden" in row) row.hidden = row.hidden === null ? undefined : Boolean(row.hidden);
  return row;
}

// Each side retains its own filter, ordering and limit. SQLite can return two
// columns with the same name, so split by position before applying AQL aliases.
function compileJoin(db, plan, sortKey, ownerId) {
  const args = [];
  function input(side) {
    const result = compile(side, sortKey);
    if (side.owner) args.push(ownerId(side.owner) ?? null);
    args.push(...result.values, side.count ?? -1);
    return result;
  }
  const left = input(plan.left);
  const right = input(plan.right);
  const conditions = plan.left.joinKeys.map(({ key }, i) => {
    const other = plan.right.joinKeys[i].key;
    validate(key, true);
    validate(other, true);
    return `l.${key} IS r.${other}`;
  });
  const sql = [
    `SELECT l.*, r.* FROM (${left.sql}) l`,
    plan.outer ? "LEFT JOIN" : "INNER JOIN",
    `(${right.sql}) r ON ${conditions.join(" AND ")}`,
    `ORDER BY ${left.order.replaceAll("s.", "l.")}, ${right.order.replaceAll("s.", "r.")} LIMIT ?`,
  ].join(" ");
  const statement = db.prepare(sql);
  statement.setReturnArrays(true);
  const names = statement.columns().map(({ name }) => name);
  function side(row, start, input) {
    const values = {};
    for (let i = start; i < start + input.width; i++) values[names[i]] = row[i];
    return values.pos === null ? null : decode(values, input.json);
  }
  return {
    statement,
    args,
    split: (row) => [side(row, 0, left), side(row, left.width, right)],
  };
}

// Hosted databases share tables across immutable snapshots and expose exec instead of prepare.
export function storageQuery(sql, snapshot, plan, count, parent) {
  const input = compile(plan, column, snapshot);
  const args = plan.owner ? [parent, ...input.values] : input.values;
  const rows = sql.exec(input.sql, ...args, count === Infinity ? -1 : count).toArray();
  for (const row of rows) decode(row, input.json);
  return rows;
}
