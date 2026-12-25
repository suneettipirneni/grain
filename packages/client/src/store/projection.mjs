import { levels } from "./selection.mjs";

export function eligible(column, minimumRelease = "public") {
  const allowed = levels.slice(levels.indexOf(minimumRelease));
  return column + " IN (" + allowed.map((level) => "'" + level + "'").join(",") + ")";
}
export function eligibleDeclaration(sql, minimumRelease) {
  if (sql.summaries)
    return `d.visibility='public' AND ${eligible("d.release", minimumRelease)} AND NOT coalesce(d.hidden,0)`;
  return `json_extract(d.body,'$.visibility')='public'
    AND ${eligible("json_extract(d.body,'$.release')", minimumRelease)}
    AND NOT coalesce(json_extract(d.body,'$.hidden'),0)`;
}
const route = "e.package=d.package AND e.declaration=d.id";

// Keep correlated probes on the two physical indexes. UNION ALL in an
// EXISTS would make SQLite materialize every route for a single ID.
export function hasRoute(sql, predicate, minimumRelease) {
  const tables = sql.routeTables ?? [sql.routes];
  return (
    "(" +
    tables
      .map((table) => {
        const level =
          minimumRelease && table !== "grain_v1_exports" ? " AND " + eligible("e.level", minimumRelease) : "";
        return `EXISTS (SELECT 1 FROM ${table} e WHERE ${predicate}${level})`;
      })
      .join(" OR ") +
    ")"
  );
}

// A child without its own route inherits the entry of its visible owner.
export function publicChild(sql, matches, minimumRelease) {
  return `${eligibleDeclaration(sql, minimumRelease)} AND (
    NOT ${hasRoute(sql, route)}
    OR ${hasRoute(sql, route + " AND " + matches)})`;
}

export function declarationProjection(fields, sql) {
  if (fields === true)
    return {
      columns: ["d.body"],
      decode: (row) => (row.body == null ? undefined : JSON.parse(row.body)),
    };
  // Walk only validated field names. Indexed fields need no JSON. A leaf like signature.text
  // can be read directly, even when the full signature has thousands of linked references.
  const columns = [];
  const decode = [];
  for (const [key, selection] of Object.entries(fields ?? {})) {
    if (key === "children") {
      columns.push("d.id AS ownerId");
    } else if (sql.summaries && ["path", "symbolId", "parent", "release", "visibility"].includes(key)) {
      columns.push("d." + key);
      decode.push((row, out) => {
        if (row[key] != null) out[key] = key === "path" ? JSON.parse(row.path) : row[key];
      });
    } else if (key === "symbolId") {
      columns.push(
        `coalesce((SELECT b.binding FROM ${sql.binding} b WHERE b.package=d.package AND b.declaration=d.id),d.id) AS symbolId`,
      );
      decode.push((row, out) => {
        out.symbolId = row.symbolId;
      });
    } else if (["id", "kind", "name", "overload"].includes(key)) {
      columns.push("d." + key);
      decode.push((row, out) => {
        if (row[key] != null) out[key] = row[key];
      });
    } else if (selection === true) {
      columns.push("d.body -> '$." + key + "' AS c" + decode.length);
      const name = "c" + decode.length;
      decode.push((row, out) => {
        if (row[name] != null) out[key] = JSON.parse(row[name]);
      });
    } else {
      for (const child of Object.keys(selection)) {
        const name = "c" + decode.length;
        columns.push("d.body -> '$." + key + "." + child + "' AS " + name);
        decode.push((row, out) => {
          if (row[name] != null) (out[key] ??= {})[child] = JSON.parse(row[name]);
        });
      }
    }
  }
  return {
    columns,
    children: fields?.children,
    decode(row) {
      const item = {};
      if (fields.signature) item.signature = {};
      if (fields.documentation) item.documentation = {};
      for (const assign of decode) assign(row, item);
      return item;
    },
  };
}

// Decode all owners together. A repeated alias can share its children, but
// the same ID in another package or conditional branch must stay separate.
export function decodeDeclarations(sql, query, rows, projection) {
  const items = rows.map(projection.decode);
  if (!projection.children || !rows.length) return items;

  const conditions = query.conditions ? JSON.stringify(query.conditions) : null;
  const groups = new Map();
  for (const [i, row] of rows.entries()) {
    if (row.ownerId == null) continue; // Empty result of a left join.
    const owner = {
      pkg: row.pkg,
      id: row.ownerId,
      entry: row.entry ?? (query.allEntries ? null : query.entryPoint),
      conditions: row.conditions ?? conditions,
    };
    const key = JSON.stringify(owner);
    if (!groups.has(key)) groups.set(key, { owner, children: [] });
    items[i].children = groups.get(key).children;
  }
  if (!groups.size) return items;

  const slots = [...groups.values()];
  const child = declarationProjection(projection.children, sql);
  const children = readChildren(
    sql,
    query.declarations?.minimumRelease ?? query.minimumRelease,
    slots.map((group) => group.owner),
    child.columns,
  );
  const decoded = decodeDeclarations(sql, query, children, child);
  for (const [i, row] of children.entries()) slots[row.slot].children.push(decoded[i]);
  return items;
}

// One indexed statement per requested level. The JSON array index is the
// owner's slot, so no grouping fields need to be exposed to the caller.
function readChildren(sql, minimumRelease, owners, columns) {
  const entry = "json_extract(o.value,'$.entry')";
  const conditions = "json_extract(o.value,'$.conditions')";
  const matches = `(${entry} IS NULL OR e.entry=${entry}) AND (${conditions} IS NULL OR e.conditions=${conditions})`;
  return sql.all(
    `
    SELECT o.key AS slot, d.package AS pkg, ${entry} AS entry, ${conditions} AS conditions, ${columns.join(",")}
    FROM json_each(?1) o CROSS JOIN grain_v1_declarations d
    WHERE d.package=json_extract(o.value,'$.pkg')
      AND ${sql.parent ?? "json_extract(d.body,'$.parent')"}=json_extract(o.value,'$.id')
      AND ${publicChild(sql, matches, minimumRelease)}
    ORDER BY o.key, +d.pos`,
    [JSON.stringify(owners)],
  );
}
