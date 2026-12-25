import { connect, Declaration, Export, Visibility, eq, ne, select } from "@graindoc/crawler/aql";
import { indexPackage } from "@graindoc/crawler";

// Keep the original public index safe for earlier clients. Only supplemental
// routes and non-primary binding IDs need additional storage.
export async function surface(view) {
  const db = connect();
  db.attach(view);
  try {
    const visible = select(Declaration).where(
      eq(Declaration.visibility, Visibility.Public),
      ne(Declaration.hidden, true),
    );
    const rows = await db.all(
      select({ id: Declaration.id, symbolId: Declaration.symbolId, release: Declaration.release }).from(
        visible,
      ),
    );
    const bindings = rows.filter((row) => row.id !== row.symbolId);
    const groups = Map.groupBy(rows, (row) => row.symbolId);
    const routes = [];
    for (const route of await db.all(select(Export))) {
      const { symbolId, entryPoint, path, conditions, release } = route;
      for (const row of groups.get(symbolId) ?? []) {
        routes.push({
          path: JSON.stringify(path),
          parent: path.length ? JSON.stringify(path.slice(0, -1)) : null,
          entry: entryPoint,
          conditions: JSON.stringify(conditions),
          binding: symbolId,
          declaration: row.id,
          pos: routes.length,
          release,
          level: row.release,
        });
      }
    }
    return { bindings, routes };
  } finally {
    db.close();
  }
}

export const supplementalSchema = `
CREATE TABLE IF NOT EXISTS grain_v1_surface (package INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS grain_v1_bindings (
  package INTEGER, declaration TEXT, binding TEXT, PRIMARY KEY(package,declaration)
);
CREATE TABLE IF NOT EXISTS grain_v1_additional_exports (
  package INTEGER, path TEXT, parent TEXT, entry TEXT, conditions TEXT,
  binding TEXT, declaration TEXT, pos INTEGER, release TEXT, level TEXT, PRIMARY KEY(package,pos)
);
CREATE INDEX IF NOT EXISTS grain_v1_additional_routes ON grain_v1_additional_exports(package,declaration,entry,conditions);
CREATE INDEX IF NOT EXISTS grain_v1_additional_paths ON grain_v1_additional_exports(package,entry,path);`;

export function saveSurface(sql, id, { routes, bindings }) {
  sql.prepare("INSERT INTO grain_v1_surface VALUES(?)").run(id);
  const primary = sql.prepare("INSERT INTO grain_v1_exports VALUES(?,?,?,?,?,?,?,?)");
  const additional = sql.prepare("INSERT INTO grain_v1_additional_exports VALUES(?,?,?,?,?,?,?,?,?,?)");
  const binding = sql.prepare("INSERT INTO grain_v1_bindings VALUES(?,?,?)");
  for (const row of bindings) binding.run(id, row.id, row.symbolId);
  for (const row of routes) {
    const args = [id, row.path, row.parent, row.entry, row.conditions, row.binding, row.declaration, row.pos];
    if (row.release === "public" && row.level === "public") primary.run(...args);
    else additional.run(...args, row.release, row.level);
  }
}

// Older files lack release and secondary binding information. Derive it
// from their saved model only when a query actually needs those fields.
async function priorSurface(sql, id) {
  const { navigation } = sql.prepare("SELECT navigation FROM grain_v1_packages WHERE id=?").get(id);
  const statement = sql.prepare("SELECT body FROM grain_v1_declarations WHERE package=? AND pos=?");
  const { bindings, routes } = await surface(
    indexPackage(navigation, (pos) => [JSON.parse(statement.get(id, pos).body)]),
  );
  // Old public rows have dense positions. Place supplemental rows before
  // the next public position, keeping their original order as a tie-breaker.
  const extra = [];
  let position = 0;
  for (const row of routes) {
    if (row.release === "public" && row.level === "public") position++;
    else extra.push({ ...row, package: id, pos: position, tie: row.pos - routes.length });
  }
  return {
    extra,
    bindings: bindings.map((row) => ({ package: id, declaration: row.id, binding: row.symbolId })),
  };
}

const publicRoutes = "SELECT *, 'public' AS release, 'public' AS level, 0 AS tie FROM grain_v1_exports";

// Older read-only images keep their public indexes. Bind only missing rows,
// as flat arrays so SQLite never reparses a package for each declaration.
export function localSource(sql, indexed, readOnly) {
  const current =
    !readOnly || !!sql.prepare("SELECT 1 FROM sqlite_schema WHERE name='grain_v1_surface'").get();
  const pending = sql.prepare(
    "SELECT id,fingerprint FROM grain_v1_packages WHERE coordinate=?" +
      (current ? " AND id NOT IN (SELECT package FROM grain_v1_surface)" : ""),
  );
  const cache = new Map();
  const base = {
    indexed,
    binding: "grain_v1_bindings",
    routes: "grain_v1_exports",
    all: (text, params) => sql.prepare(text).all(...params),
  };
  const tables = ["grain_v1_exports"];
  let routes = publicRoutes;
  if (current) {
    routes += " UNION ALL SELECT *,0 AS tie FROM grain_v1_additional_exports";
    tables.push("grain_v1_additional_exports");
  }
  return async (q) => {
    const extended = q.minimumRelease && q.minimumRelease !== "public";
    if (!q.declarations && !extended && !q.fields.declarations?.children && !q.fields.declarations?.symbolId)
      return base;
    const extra = [],
      bindings = [];
    for (const { id, fingerprint } of pending.all(q.coordinate)) {
      const key = id + ":" + fingerprint;
      if (!cache.has(key)) cache.set(key, priorSurface(sql, id));
      const legacy = await cache.get(key);
      for (const row of legacy.extra) extra.push(row);
      for (const row of legacy.bindings) bindings.push(row);
    }
    const source = { ...base, extended, routeTables: tables, routes: "(" + routes + ")" };
    if (current && !extra.length && !bindings.length) return source;
    return legacySource(source, extra, bindings, current);
  };
}

function legacySource(source, extra, bindings, current) {
  const rows = JSON.stringify(extra);
  const ids = JSON.stringify(bindings);
  return {
    ...source,
    routes: "(SELECT * FROM " + source.routes + " UNION ALL SELECT * FROM legacy_routes)",
    routeTables: [...source.routeTables, "legacy_routes"],
    routeOrder: source.extended ? ",e.tie" : "",
    binding: "combined_bindings",
    all(text, params) {
      const ctes = `legacy_routes AS MATERIALIZED (
        SELECT value->>'$.package' AS package,value->>'$.path' AS path,value->>'$.parent' AS parent,
          value->>'$.entry' AS entry,value->>'$.conditions' AS conditions,value->>'$.binding' AS binding,
          value->>'$.declaration' AS declaration,value->>'$.pos' AS pos,value->>'$.release' AS release,
          value->>'$.level' AS level,value->>'$.tie' AS tie FROM json_each(?${params.length + 1})),
        combined_bindings AS MATERIALIZED (
          SELECT value->>'$.package' AS package,value->>'$.declaration' AS declaration,value->>'$.binding' AS binding
          FROM json_each(?${params.length + 2}) ${current ? "UNION ALL SELECT * FROM grain_v1_bindings" : ""})`;
      return source.all(withTables(ctes, text), [...params, rows, ids]);
    },
  };
}

export function withTables(ctes, text) {
  // The adapter reserves bindings after the query's parameters, even though
  // its CTE appears first. Number anonymous bindings before prepending it.
  let position = 0;
  text = text.replace(/\?(\d*)/g, (_, index) => "?" + (index || ++position));
  const prefix = "WITH RECURSIVE ";
  return prefix + ctes + (text.startsWith(prefix) ? ", " + text.slice(prefix.length) : " " + text);
}
