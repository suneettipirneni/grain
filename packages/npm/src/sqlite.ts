import { createPackageView } from "@graindoc/crawler";
import { createDatabase, type Database } from "@graindoc/crawler/aql";
import { catalog, type NpmPackage } from "./database.js";

/** The synchronous subset used from an existing node:sqlite DatabaseSync. */
export interface SQLite {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...args: (string | number)[]): unknown;
    get(...args: (string | number)[]): unknown;
    all(): unknown[];
  };
}

/** Import immutable aliases together. Never hold a write lock during an npm request. */
export async function saveNpmPackages(db: SQLite, packages: readonly NpmPackage[]) {
  const entries = catalog(packages);
  const snapshots = [];
  for (const [alias, entry] of entries) {
    const snapshot = await entry.read();
    if (snapshot.metadata.message) throw Error(alias + ": " + snapshot.metadata.message);
    snapshots.push({ alias, ...snapshot });
  }

  // A savepoint also works when the caller already owns a transaction.
  db.exec("SAVEPOINT grain_npm_import");
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS grain_npm_packages (
        alias TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, version TEXT NOT NULL,
        metadata TEXT NOT NULL, navigation TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS grain_npm_declarations (
        alias TEXT REFERENCES grain_npm_packages(alias), id TEXT NOT NULL,
        body TEXT NOT NULL, PRIMARY KEY(alias, id)
      );
    `);
    const insert = db.prepare(
      "INSERT INTO grain_npm_packages(alias,name,version,metadata,navigation) VALUES(?,?,?,?,?)",
    );
    const declaration = db.prepare("INSERT INTO grain_npm_declarations(alias,id,body) VALUES(?,?,?)");
    for (const { alias, pkg, metadata } of snapshots) {
      const symbols = pkg.symbols.map(({ id, name, kind, path, parent, visibility, release, hidden, overload }) =>
        ({ id, name, kind, path, parent, visibility, release, hidden, overload }));
      insert.run(alias, pkg.id.name, pkg.id.version, JSON.stringify(metadata), JSON.stringify({ ...pkg, symbols }));
      for (const row of pkg.symbols) declaration.run(alias, row.id, JSON.stringify(row));
    }
    db.exec("RELEASE grain_npm_import");
  } catch (error) {
    db.exec("ROLLBACK TO grain_npm_import; RELEASE grain_npm_import");
    throw error;
  }
}

/** Open the saved catalog without network access. Only read bodies for matching declarations. */
export function openNpmDatabase(db: SQLite): Database {
  const releases = db.prepare("SELECT alias,name,version FROM grain_npm_packages ORDER BY rowid").all() as {
    alias: string;
    name: string;
    version: string;
  }[];
  const pkg = db.prepare("SELECT metadata,navigation FROM grain_npm_packages WHERE alias=?");
  const declaration = db.prepare("SELECT body FROM grain_npm_declarations WHERE alias=? AND id=?");
  const views = new Map<string, ReturnType<typeof createPackageView>>();
  return createDatabase({
    ecosystem: "npm",
    language: "typescript",
    packages: releases.map((row) => row.name),
    async releases(name) {
      return releases.filter((row) => row.name === name);
    },
    async load({ alias }) {
      const cached = views.get(alias);
      if (cached) return cached;
      const { metadata, navigation } = pkg.get(alias) as { metadata: string; navigation: string };
      const view = createPackageView(
        navigation,
        id => JSON.parse((declaration.get(alias, id) as { body: string }).body),
      );
      const source = { ...view, metadata: JSON.parse(metadata) };
      views.set(alias, source);
      return source;
    },
  });
}
