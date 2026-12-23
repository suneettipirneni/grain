import { relations, exportRows } from "./relations.mjs";
import { sqliteQuery } from "./sqlite-query.mjs";
import { DatabaseSync } from "node:sqlite";
import { openSync, closeSync, unlinkSync } from "node:fs";
import { entryKey, rank, rootKey, selects } from "./crawler.mjs";

const version = 1;

// Keep hot columns separate from declaration payloads. The integer primary key
// also preserves source order when a query uses a secondary index.
function populate(db, view) {
  db.exec(`
    BEGIN;
    PRAGMA user_version = ${version};
    CREATE TABLE package (identity TEXT NOT NULL, utf16 TEXT);
    CREATE TABLE bindings (pos INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, name TEXT, path TEXT, parentId TEXT);
    CREATE TABLE api_exports (pos INTEGER PRIMARY KEY, symbolId TEXT NOT NULL REFERENCES bindings(id),
      path TEXT NOT NULL, entryPoint TEXT NOT NULL, conditions TEXT NOT NULL, release TEXT);
    CREATE TABLE symbols (
      pos INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, name TEXT, kind TEXT, parent TEXT,
      visibility TEXT, release TEXT, hidden INTEGER, overload INTEGER, path TEXT, symbolId TEXT NOT NULL REFERENCES bindings(id)
    );
    CREATE TABLE declarations (pos INTEGER PRIMARY KEY REFERENCES symbols(pos), body TEXT NOT NULL);
    CREATE TABLE routes (path TEXT, entry TEXT, release INTEGER, pos INTEGER);
  `);
  // Record exceptional sort columns once instead of scanning on first use.
  const utf16 = ["id", "name", "parent", "kind"].filter((key) =>
    view.meta.symbols.some((row) => /[\u{10000}-\u{10ffff}]/u.test(row[key])),
  );
  db.prepare("INSERT INTO package VALUES (?,?)").run(
    JSON.stringify({ ...view.meta.id, language: view.meta.language }),
    JSON.stringify(utf16),
  );
  const { bindings, primary } = relations(view.meta.symbols, view.declaration.bind(view));
  const binding = db.prepare("INSERT INTO bindings(id,name,path,parentId) VALUES (?,?,?,?)");
  for (const row of bindings.values())
    binding.run(row.id, row.name, JSON.stringify(row.path), row.parentId ?? null);
  const alias = db.prepare(
    "INSERT INTO api_exports(symbolId,path,entryPoint,conditions,release) VALUES (?,?,?,?,?)",
  );
  for (const row of exportRows(view, primary))
    alias.run(
      row.symbolId,
      JSON.stringify(row.path),
      row.entryPoint,
      JSON.stringify(row.conditions),
      row.release,
    );
  const summary = db.prepare("INSERT INTO symbols VALUES (?,?,?,?,?,?,?,?,?,?,?)");
  const detail = db.prepare("INSERT INTO declarations VALUES (?,?)");
  const route = db.prepare("INSERT INTO routes VALUES (?,?,?,?)");
  const positions = new Map();
  for (const [i, row] of view.meta.symbols.entries()) {
    positions.set(row.id, i);
    summary.run(
      i,
      row.id,
      row.name,
      row.kind,
      row.parent ?? null,
      row.visibility,
      row.release,
      row.hidden == null ? null : Number(row.hidden),
      row.overload ?? null,
      JSON.stringify(row.path),
      primary.get(row.id),
    );
    detail.run(i, JSON.stringify(view.declaration(row.id)));
  }
  // walk applies effective release and hidden ancestors, including aliases.
  const paths = new Set(view.entryPoints({ minimumRelease: "internal" }).map((point) => point.path));
  for (const path of paths) {
    for (const { symbol, export: item, release } of view.walk({
      minimumRelease: "internal",
      entryPoint: { path },
    })) {
      if (symbol)
        route.run(
          JSON.stringify(item.path),
          JSON.stringify(item.entry_point ?? { path: "." }),
          rank(release),
          positions.get(symbol.id),
        );
    }
  }
  db.exec(`
    CREATE INDEX by_symbol ON symbols(symbolId);
    CREATE INDEX exports_by_path ON api_exports(path,entryPoint);
    CREATE INDEX exports_by_symbol ON api_exports(symbolId);
    CREATE INDEX by_path ON routes(path);
    CREATE INDEX by_parent ON symbols(parent);
    CREATE INDEX by_name ON symbols(name);
    CREATE INDEX by_kind ON symbols(kind);
    CREATE INDEX by_kind_name ON symbols(kind,name);
    ANALYZE;
    COMMIT;
  `);
}

export function writeSQLite(view, path) {
  closeSync(openSync(path, "wx"));
  try {
    const db = new DatabaseSync(path);
    try {
      populate(db, view);
    } finally {
      db.close();
    }
  } catch (error) {
    unlinkSync(path);
    throw error;
  }
}

function reader(db, engine) {
  if (db.prepare("PRAGMA user_version").get().user_version !== version)
    throw Error("Unsupported AQL database");
  const route = db.prepare(`SELECT r.entry,s.id,s.kind,s.overload FROM routes r
    JOIN symbols s ON r.pos=s.pos WHERE r.path=? AND r.release>=?`);
  function ownerId({ path, options = {} }) {
    const key = JSON.stringify(typeof path === "string" ? [path] : path);
    let id;
    for (const row of route.all(key, rank(options.minimumRelease))) {
      const entry = JSON.parse(row.entry);
      if (options.entryPoint ? !selects(options.entryPoint, entry) : entryKey(entry) !== rootKey) continue;
      if (options.kind && row.kind !== options.kind) continue;
      if (options.overload != null && row.overload !== options.overload) continue;
      if (id !== undefined && id !== row.id) return undefined;
      id = row.id;
    }
    return id;
  }
  const metadata = db.prepare("SELECT * FROM package").get();
  const identity = JSON.parse(metadata.identity);
  const sql = sqliteQuery(db, ownerId, metadata.utf16);
  const reader =
    engine === "sqlite"
      ? {
          ...sql,
          readRow: decodeBody,
        }
      : jsReader(db, ownerId);
  return { identity, ...reader, tableQuery: sql.query, close: () => db.close() };
}

function decodeBody(row) {
  if (!row.body) return row;
  const body = JSON.parse(row.body);
  if (row.symbolId != null) body.symbolId = row.symbolId;
  return body;
}

function jsReader(db, ownerId) {
  const body = db.prepare("SELECT body FROM declarations WHERE pos=?");
  const queries = new Map();
  for (const key of ["id", "name", "kind", "parent", null]) {
    queries.set(
      key,
      db.prepare(`SELECT * FROM symbols ${key ? "WHERE " + key + " IS ?" : ""} ORDER BY pos`),
    );
  }
  function candidates(owner, filters) {
    const parent = owner && ownerId(owner);
    if (owner && parent === undefined) return [];
    const match = filters.find((f) => !f.negate && !f.inArray && queries.has(f.column.key));
    const rows = owner
      ? queries.get("parent").all(parent)
      : match
        ? queries.get(match.column.key).all(match.value ?? null)
        : queries.get(null).all();
    for (const row of rows) {
      row.parent ??= undefined;
      row.overload ??= undefined;
      row.hidden = row.hidden == null ? undefined : Boolean(row.hidden);
      row.path = JSON.parse(row.path);
    }
    return rows;
  }
  return {
    candidates,
    readRow(row) {
      return row.body || row.pos == null ? decodeBody(row) : JSON.parse(body.get(row.pos).body);
    },
  };
}

export function openSQLite(path, { engine = "sqlite" } = {}) {
  if (engine !== "sqlite" && engine !== "js") throw new TypeError("Invalid SQLite execution engine");
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return reader(db, engine);
  } catch (error) {
    db.close();
    throw error;
  }
}
