import { project, validateQuery } from "./selection.mjs";

function declarationProjection(fields) {
  // Walk only validated field names. Indexed fields need no JSON. A leaf like signature.text
  // can be read directly, even when the full signature has thousands of linked references.
  const columns = [];
  const decode = [];
  for (const [key, selection] of Object.entries(fields ?? {})) {
    if (["id", "kind", "name", "overload"].includes(key)) {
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
    decode(row) {
      const item = {};
      if (fields.signature) item.signature = {};
      if (fields.documentation) item.documentation = {};
      for (const assign of decode) assign(row, item);
      return item;
    },
  };
}

export function read(sql, statement, snapshot, indexed) {
  const q = validateQuery(statement);
  if (q.fields.package) return readPackages(sql, q, snapshot, indexed);
  const projection = declarationProjection(q.fields.declarations);
  if (q.declarations) return readDeclarations(sql, q, projection, snapshot);
  const where = ["p.coordinate=?", "e.entry=?"];
  const params = [q.coordinate, q.entryPoint];
  if (snapshot) {
    where.push("p.id IN (SELECT package FROM grain_v1_pins WHERE name=?)");
    params.push(snapshot);
  }
  for (const key of ["path", "conditions", "parent"]) {
    if (q[key] !== undefined) {
      where.push("e." + key + "=?");
      params.push(JSON.stringify(q[key]));
    }
  }
  if (q.symbolId !== undefined) {
    where.push("e.binding=?");
    params.push(q.symbolId);
  }
  if (q.ids) {
    if (!q.ids.length) return [];
    where.push("e.declaration IN (SELECT value FROM json_each(?))");
    params.push(JSON.stringify(q.ids));
  }
  const fields = q.fields.declarations;
  // The primary key would force SQLite to parse the body for every path.
  const summary =
    indexed &&
    fields &&
    Object.keys(fields).some((key) => ["path", "parent", "visibility", "release"].includes(key));
  const index = summary ? "INDEXED BY grain_v1_summaries" : "";
  const routes = indexed && q.ids ? "INDEXED BY grain_v1_declaration_routes" : "";
  const columns = ["p.id AS pkg", "e.path", "e.binding", "e.entry", "e.conditions", ...projection.columns];
  const rows = sql
    .prepare(
      `SELECT ${columns.join(",")} FROM grain_v1_packages p
    JOIN grain_v1_exports e ${routes} ON p.id=e.package
    ${fields ? `JOIN grain_v1_declarations d ${index} ON d.package=p.id AND d.id=e.declaration` : ""}
    WHERE ${where.join(" AND ")} ORDER BY p.id,+e.pos`,
    )
    .all(...params);
  const groups = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.pkg, row.entry, row.conditions, row.path, row.binding]);
    if (!groups.has(key))
      groups.set(key, {
        path: JSON.parse(row.path),
        entryPoint: row.entry,
        conditions: JSON.parse(row.conditions),
        symbolId: row.binding,
        declarations: [],
      });
    if (fields) groups.get(key).declarations.push(projection.decode(row));
  }
  return Array.from(groups.values(), (group) => project(group, q.fields));
}

// A declaration may be reachable through its owner without having an export of
// its own. Stop at the nearest exported declaration so a conditional child
// cannot borrow a different entry from its parent. UNION breaks parent cycles.
function readDeclarations(sql, q, projection, snapshot) {
  const { ids, parent } = q.declarations;
  const requested = ids ?? parent;
  if (!requested.length) return [];
  const params = [
    JSON.stringify([...new Set(requested)]),
    q.coordinate,
    q.entryPoint,
    q.conditions ? JSON.stringify(q.conditions) : null,
  ];
  const pin = snapshot ? "AND p.id IN (SELECT package FROM grain_v1_pins WHERE name=?5)" : "";
  if (snapshot) params.push(snapshot);
  const matches = "e.entry=?3 AND (?4 IS NULL OR e.conditions=?4)";
  const owned = `json_extract(d.body,'$.visibility')='public'
    AND json_extract(d.body,'$.release')='public'
    AND NOT coalesce(json_extract(d.body,'$.hidden'),0)`;
  const route = "e.package=d.package AND e.declaration=d.id";
  // A single-entry model can also contain public roots with no export path.
  // Its identity stores the resolved [path, conditions] independently of navigation.
  const soleEntry = `json_array_length(p.identity,'$[1]')=1
    AND json_extract(json_extract(p.identity,'$[1][0]'),'$[0]')=?3
    AND (?4 IS NULL OR json_extract(json_extract(p.identity,'$[1][0]'),'$[1]')=?4)`;
  const query = `WITH RECURSIVE owners(pkg, requested, current, sole) AS (
    SELECT p.id, value, value, ${soleEntry}
    FROM grain_v1_packages p CROSS JOIN json_each(?1) WHERE p.coordinate=?2 ${pin}
    UNION
    SELECT o.pkg, o.requested, json_extract(d.body,'$.parent'), o.sole
    FROM owners o JOIN grain_v1_declarations d ON d.package=o.pkg AND d.id=o.current
    WHERE NOT EXISTS (SELECT 1 FROM grain_v1_exports e WHERE ${route})
      AND ${owned}
  ), visible AS (
    SELECT o.pkg, o.requested FROM owners o
    WHERE (o.current IS NULL AND o.sole)
       OR EXISTS (SELECT 1 FROM grain_v1_exports e
         WHERE e.package=o.pkg AND e.declaration=o.current AND ${matches})
  )`;
  const key = ids ? "d.id" : "json_extract(d.body,'$.parent')";
  const filter = ids
    ? ""
    : `AND ${owned} AND (
      NOT EXISTS (SELECT 1 FROM grain_v1_exports e WHERE ${route})
      OR EXISTS (SELECT 1 FROM grain_v1_exports e WHERE ${route} AND ${matches}))`;
  // Sorting the small result explicitly keeps SQLite from preferring a scan
  // of (package,pos) over the much more selective parent expression index.
  const rows = sql
    .prepare(
      `${query}
    SELECT v.pkg, v.requested, d.pos, ${projection.columns.join(",")}
    FROM visible v LEFT JOIN grain_v1_declarations d ON d.package=v.pkg AND ${key}=v.requested
    ${filter} ORDER BY v.pkg, +d.pos`,
    )
    .all(...params);
  const packages = new Map();
  const values = new Map();
  const result = [];
  for (const row of rows) {
    if (packages.has(row.requested) && packages.get(row.requested) !== row.pkg)
      throw Error("Ambiguous declaration ID. Specify a unique entry and conditions.");
    packages.set(row.requested, row.pkg);
    // An owner with zero children still counts when checking for ambiguity.
    if (row.pos == null) continue;
    const item = project(projection.decode(row), q.fields.declarations);
    if (ids) values.set(row.requested, item);
    else result.push(item);
  }
  return ids ? requested.map((id) => values.get(id) ?? null) : result;
}

// The stored identity describes entries actually saved, whereas npm metadata
// may advertise additional entries that have never been imported.
function readPackages(sql, q, snapshot, indexed) {
  const fields = q.fields.package;
  const columns = ["identity"];
  if (fields.language) columns.push("language");
  if (fields.metadata) columns.push(`navigation -> '$.extensions."grain.npm"' AS metadata`);
  const index = indexed ? "INDEXED BY grain_v1_package_info" : "";
  const pin = snapshot ? "AND id IN (SELECT package FROM grain_v1_pins WHERE name=?)" : "";
  const rows = sql
    .prepare(
      `SELECT ${columns.join(",")} FROM grain_v1_packages ${index}
    WHERE coordinate=? ${pin} ORDER BY id`,
    )
    .all(q.coordinate, ...(snapshot ? [snapshot] : []));
  const results = [];
  for (const row of rows) {
    const [spec, points] = JSON.parse(row.identity);
    const entries = points
      .map((point) => {
        const [path, conditions] = JSON.parse(point);
        return { path, conditions };
      })
      .filter(
        ({ path, conditions }) =>
          q.allEntries ||
          (path === q.entryPoint &&
            (!q.conditions || JSON.stringify(conditions) === JSON.stringify(q.conditions))),
      );
    if (!entries.length && !q.allEntries) continue;
    const start = spec.indexOf(":"),
      end = spec.lastIndexOf("@");
    const id = {
      ecosystem: spec.slice(0, start),
      name: spec.slice(start + 1, end),
      version: spec.slice(end + 1),
    };
    results.push(
      project(
        {
          id,
          language: row.language,
          entries,
          metadata: row.metadata ? JSON.parse(row.metadata) : undefined,
        },
        fields,
      ),
    );
  }
  return results;
}
