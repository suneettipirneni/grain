import { project, validateQuery } from "./selection.mjs";
import {
  declarationProjection,
  eligible,
  eligibleDeclaration,
  hasRoute,
  publicChild,
  decodeDeclarations,
} from "./projection.mjs";

export async function read(source, statement, snapshot) {
  const q = validateQuery(statement);
  const sql = await source(q);
  const indexed = sql.indexed;
  if (q.fields.package) return readPackages(sql, q, snapshot, indexed);
  const projection = declarationProjection(q.fields.declarations, sql);
  if (q.declarations) return readDeclarations(sql, q, projection, snapshot);
  const where = ["p.coordinate=?"];
  const params = [q.coordinate];
  if (!q.allEntries) {
    where.push("e.entry=?");
    params.push(q.entryPoint);
  }
  if (sql.extended) {
    where.push(eligible("e.release", q.minimumRelease), eligible("e.level", q.minimumRelease));
  }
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
  const routes = indexed && q.ids && !sql.extended ? "INDEXED BY grain_v1_declaration_routes" : "";
  const columns = [
    sql.extended ? "e.release" : "'public' AS release",
    "p.id AS pkg",
    "e.path",
    "e.binding",
    "e.entry",
    "e.conditions",
    ...projection.columns,
  ];
  // Keep path and binding lookups ahead of declaration hydration.
  const rows = sql.all(
    `SELECT ${columns.join(",")} FROM grain_v1_packages p
    JOIN ${sql.extended ? sql.routes : "grain_v1_exports"} e ${routes} ON p.id=e.package
    ${fields ? `CROSS JOIN grain_v1_declarations d ${index} ON d.package=p.id AND d.id=e.declaration` : ""}
    WHERE ${where.join(" AND ")} ORDER BY p.id,+e.pos${sql.routeOrder ?? ""}`,
    params,
  );
  const items = fields ? decodeDeclarations(sql, q, rows, projection) : [];
  const groups = new Map();
  for (const [index, row] of rows.entries()) {
    const key = JSON.stringify([row.pkg, row.entry, row.conditions, row.path, row.binding]);
    if (!groups.has(key))
      groups.set(key, {
        path: JSON.parse(row.path),
        entryPoint: row.entry,
        conditions: JSON.parse(row.conditions),
        symbolId: row.binding,
        release: row.release,
        declarations: [],
      });
    if (fields) groups.get(key).declarations.push(items[index]);
  }
  return Array.from(groups.values(), (group) => project(group, q.fields));
}

// A declaration may be reachable through its owner without having an export of
// its own. Stop at the nearest exported declaration so a conditional child
// cannot borrow a different entry from its parent. UNION breaks parent cycles.
function readDeclarations(sql, q, projection, snapshot) {
  const { ids, parent, name, minimumRelease, limit } = q.declarations;
  const requested = ids ?? parent;
  if (requested?.length === 0 || limit === 0) return [];
  const params = [
    name ?? (requested ? JSON.stringify([...new Set(requested)]) : null),
    q.coordinate,
    q.allEntries ? null : q.entryPoint,
    q.conditions ? JSON.stringify(q.conditions) : null,
  ];
  const pin = snapshot ? "AND p.id IN (SELECT package FROM grain_v1_pins WHERE name=?5)" : "";
  if (snapshot) params.push(snapshot);
  const matches = "(?3 IS NULL OR e.entry=?3) AND (?4 IS NULL OR e.conditions=?4)";
  const owned = eligibleDeclaration(sql, minimumRelease);
  // A single-entry model can also contain public roots with no export path.
  // Its identity stores the resolved [path, conditions] independently of navigation.
  const soleEntry = `?3 IS NULL OR json_array_length(p.identity,'$[1]')=1
    AND json_extract(json_extract(p.identity,'$[1][0]'),'$[0]')=?3
    AND (?4 IS NULL OR json_extract(json_extract(p.identity,'$[1][0]'),'$[1]')=?4)`;
  const candidates = requested
    ? "CROSS JOIN json_each(?1)"
    : "JOIN grain_v1_declarations candidate ON candidate.package=p.id AND " +
      (name ? "candidate.name=?1" : "?1 IS NULL");
  const id = requested ? "value" : "candidate.id";
  const query = `WITH RECURSIVE owners(pkg, requested, current, sole) AS (
    SELECT p.id, ${id}, ${id}, ${soleEntry}
    FROM grain_v1_packages p ${candidates} WHERE p.coordinate=?2 ${pin}
    UNION
    SELECT o.pkg, o.requested, ${sql.parent ?? "json_extract(d.body,'$.parent')"}, o.sole
    FROM owners o JOIN grain_v1_declarations d ON d.package=o.pkg AND d.id=o.current
    WHERE NOT ${hasRoute(sql, "e.package=d.package AND e.declaration=d.id")}
      AND ${owned}
  ), visible AS (
    SELECT o.pkg, o.requested FROM owners o
    WHERE (o.current IS NULL AND o.sole)
       OR ${hasRoute(sql, "e.package=o.pkg AND e.declaration=o.current AND " + matches, minimumRelease ?? "public")}
  )`;
  const key = parent ? (sql.parent ?? "json_extract(d.body,'$.parent')") : "d.id";
  const filter = parent ? "AND " + publicChild(sql, matches, minimumRelease) : "";
  // Sorting the small result explicitly keeps SQLite from preferring a scan
  // of (package,pos) over the much more selective parent expression index.
  const join = `FROM visible v LEFT JOIN grain_v1_declarations d ON d.package=v.pkg AND ${key}=v.requested ${filter}`;
  const columns = projection.columns.join(",");
  const checkAmbiguity = !!(ids || parent || name);
  const ambiguous = "Ambiguous declaration ID. Specify a unique entry and conditions.";
  // A LIMIT can hide a second owner, even when that owner has no children.
  if (
    limit !== undefined &&
    checkAmbiguity &&
    !sql.singlePackage &&
    sql.all(query + " SELECT requested FROM visible GROUP BY requested HAVING count(*)>1 LIMIT 1", params)
      .length
  )
    throw Error(ambiguous);
  // Materialize only keys before expanding full bodies for a bounded walk.
  const rows =
    limit === undefined
      ? sql.all(
          `${query} SELECT v.pkg, v.requested, d.pos, ${columns} ${join} ORDER BY v.pkg, +d.pos`,
          params,
        )
      : sql.all(
          `${query}, picked AS MATERIALIZED (
        SELECT v.pkg, v.requested, d.id, d.pos ${join} WHERE d.pos IS NOT NULL
        ORDER BY v.pkg, +d.pos LIMIT ?${params.length + 1})
      SELECT v.pkg, v.requested, v.pos, ${columns} FROM picked v JOIN grain_v1_declarations d
      ON d.package=v.pkg AND d.id=v.id ORDER BY v.pkg,v.pos`,
          [...params, limit],
        );
  const items = decodeDeclarations(sql, q, rows, projection);
  const packages = new Map();
  const values = new Map();
  const result = [];
  for (const [index, row] of rows.entries()) {
    if (checkAmbiguity && packages.has(row.requested) && packages.get(row.requested) !== row.pkg)
      throw Error(ambiguous);
    packages.set(row.requested, row.pkg);
    // An owner with zero children still counts when checking for ambiguity.
    if (row.pos == null) continue;
    const item = project(items[index], q.fields.declarations);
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
  const rows = sql.all(
    `SELECT ${columns.join(",")} FROM grain_v1_packages ${index}
    WHERE coordinate=? ${pin} ORDER BY id`,
    [q.coordinate, ...(snapshot ? [snapshot] : [])],
  );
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
