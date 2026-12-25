export const owned = `json_extract(d.body,'$.visibility')='public'
    AND json_extract(d.body,'$.release')='public'
    AND NOT coalesce(json_extract(d.body,'$.hidden'),0)`;
export const route = "e.package=d.package AND e.declaration=d.id";

// A child without its own route inherits the entry of its visible owner.
export function publicChild(matches) {
  return `${owned} AND (
    NOT EXISTS (SELECT 1 FROM grain_v1_exports e WHERE ${route})
    OR EXISTS (SELECT 1 FROM grain_v1_exports e WHERE ${route} AND ${matches}))`;
}

export function declarationProjection(fields) {
  // Walk only validated field names. Indexed fields need no JSON. A leaf like signature.text
  // can be read directly, even when the full signature has thousands of linked references.
  const columns = [];
  const decode = [];
  for (const [key, selection] of Object.entries(fields ?? {})) {
    if (key === "children") {
      columns.push("d.id AS ownerId");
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
    const owner = { pkg: row.pkg, id: row.ownerId, conditions: row.conditions ?? conditions };
    const key = JSON.stringify(owner);
    if (!groups.has(key)) groups.set(key, { owner, children: [] });
    items[i].children = groups.get(key).children;
  }
  if (!groups.size) return items;

  const slots = [...groups.values()];
  const child = declarationProjection(projection.children);
  const children = readChildren(
    sql,
    query.entryPoint,
    slots.map((group) => group.owner),
    child.columns,
  );
  const decoded = decodeDeclarations(sql, query, children, child);
  for (const [i, row] of children.entries()) slots[row.slot].children.push(decoded[i]);
  return items;
}

// One indexed statement per requested level. The JSON array index is the
// owner's slot, so no grouping fields need to be exposed to the caller.
function readChildren(sql, entry, owners, columns) {
  const conditions = "json_extract(o.value,'$.conditions')";
  const matches = `e.entry=?2 AND (${conditions} IS NULL OR e.conditions=${conditions})`;
  return sql
    .prepare(
      `
    SELECT o.key AS slot, d.package AS pkg, ${conditions} AS conditions, ${columns.join(",")}
    FROM json_each(?1) o CROSS JOIN grain_v1_declarations d
    WHERE d.package=json_extract(o.value,'$.pkg')
      AND json_extract(d.body,'$.parent')=json_extract(o.value,'$.id')
      AND ${publicChild(matches)}
    ORDER BY o.key, +d.pos`,
    )
    .all(JSON.stringify(owners), entry);
}
