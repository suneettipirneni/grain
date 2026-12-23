import { declaration } from "./declaration.mjs";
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
    CREATE TABLE symbols (
      pos INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, name TEXT, kind TEXT, parent TEXT,
      visibility TEXT, release TEXT, hidden INTEGER, overload INTEGER, path TEXT
    );
    CREATE TABLE declarations (pos INTEGER PRIMARY KEY, body TEXT NOT NULL);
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
  const summary = db.prepare("INSERT INTO symbols VALUES (?,?,?,?,?,?,?,?,?,?)");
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
  function ownerId(owner) {
    const { path, options = {} } = owner;
    if (owner.self) {
      return declaration(owner, (parts) =>
        route.all(JSON.stringify(parts), rank(options.minimumRelease)).filter((row) => {
          const entry = JSON.parse(row.entry);
          return options.entryPoint ? selects(options.entryPoint, entry) : entryKey(entry) === rootKey;
        }),
      )?.id;
    }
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
  const reader =
    engine === "sqlite"
      ? {
          ...sqliteQuery(db, ownerId, metadata.utf16),
          readRow: (row) => (row.body ? JSON.parse(row.body) : row),
        }
      : jsReader(db, ownerId);
  return { identity, ...reader, close: () => db.close() };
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
    const match = filters.find((f) => !f.negate && queries.has(f.column.key));
    const rows = owner
      ? queries.get(owner.self ? "id" : "parent").all(parent)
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
      return JSON.parse(body.get(row.pos).body);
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
