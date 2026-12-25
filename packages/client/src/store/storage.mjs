import { indexPackage } from "@graindoc/crawler";
import { createDatabase } from "@graindoc/crawler/aql";
import { prepareModel } from "./prepare.mjs";
import { coordinate, packageQuery } from "./selection.mjs";
import { read } from "./read.mjs";

// Only Grain-owned tables are touched. No PRAGMA changes, implicit migrations or connection ownership.
const schema = `
CREATE TABLE IF NOT EXISTS grain_v1_packages (
  id INTEGER PRIMARY KEY, coordinate TEXT NOT NULL, identity TEXT NOT NULL UNIQUE,
  fingerprint TEXT NOT NULL, language TEXT NOT NULL, navigation TEXT NOT NULL, size INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS grain_v1_coordinates ON grain_v1_packages(coordinate);
CREATE INDEX IF NOT EXISTS grain_v1_package_info ON grain_v1_packages(
  coordinate,identity,language,navigation -> '$.extensions."grain.npm"'
);
CREATE TABLE IF NOT EXISTS grain_v1_declarations (
  package INTEGER, id TEXT, pos INTEGER, name TEXT, kind TEXT, overload INTEGER, body TEXT,
  PRIMARY KEY(package,id), UNIQUE(package,pos)
);
CREATE INDEX IF NOT EXISTS grain_v1_names ON grain_v1_declarations(package,name,id);
CREATE TABLE IF NOT EXISTS grain_v1_exports (
  package INTEGER, path TEXT, parent TEXT, entry TEXT, conditions TEXT,
  binding TEXT, declaration TEXT, pos INTEGER, PRIMARY KEY(package,pos)
);
CREATE INDEX IF NOT EXISTS grain_v1_paths ON grain_v1_exports(package,entry,path);
CREATE INDEX IF NOT EXISTS grain_v1_parents ON grain_v1_exports(package,entry,parent);
CREATE INDEX IF NOT EXISTS grain_v1_declaration_routes ON grain_v1_exports(package,declaration,entry,conditions);
CREATE INDEX IF NOT EXISTS grain_v1_owners ON grain_v1_declarations(package,json_extract(body,'$.parent'),pos);
CREATE INDEX IF NOT EXISTS grain_v1_summaries ON grain_v1_declarations(
  package,id,name,kind,overload,body -> '$.path',body -> '$.parent',body -> '$.visibility',body -> '$.release'
);
CREATE TABLE IF NOT EXISTS grain_v1_pins (
  name TEXT NOT NULL, package INTEGER NOT NULL, PRIMARY KEY(name,package)
);`;

function atomic(sql, write) {
  sql.exec("SAVEPOINT grain_store");
  try {
    const result = write();
    sql.exec("RELEASE grain_store");
    return result;
  } catch (error) {
    sql.exec("ROLLBACK TO grain_store; RELEASE grain_store");
    throw error;
  }
}

function put(sql, input) {
  const { key, alias, pkg, navigation, fingerprint, bodies, rows, symbols, size } = input;
  const found = sql.prepare("SELECT fingerprint FROM grain_v1_packages WHERE identity=?").get(key);
  if (found) {
    if (found.fingerprint !== fingerprint) throw Error("Different content already stored for " + alias);
    return;
  }
  const { id } = sql
    .prepare(
      `INSERT INTO grain_v1_packages
    (coordinate,identity,fingerprint,language,navigation,size) VALUES(?,?,?,?,?,?) RETURNING id`,
    )
    .get(alias, key, fingerprint, pkg.language, navigation, size);
  const declaration = sql.prepare("INSERT INTO grain_v1_declarations VALUES(?,?,?,?,?,?,?)");
  symbols.forEach((row, i) =>
    declaration.run(id, row.id, i, row.name, row.kind, row.overload ?? null, bodies[i]),
  );
  const route = sql.prepare("INSERT INTO grain_v1_exports VALUES(?,?,?,?,?,?,?,?)");
  rows.forEach(({ left, right }, i) =>
    route.run(
      id,
      JSON.stringify(left.path),
      left.path.length ? JSON.stringify(left.path.slice(0, -1)) : null,
      left.entryPoint,
      JSON.stringify(left.conditions),
      left.symbolId,
      right.id,
      i,
    ),
  );
}

function catalog(sql, snapshot) {
  const records = sql
    .prepare(
      "SELECT id,identity,coordinate,language FROM grain_v1_packages" +
        (snapshot ? " WHERE id IN (SELECT package FROM grain_v1_pins WHERE name=?)" : "") +
        " ORDER BY id",
    )
    .all(...(snapshot ? [snapshot] : []));
  const releases = records.map(({ id, coordinate, language, identity }) => {
    const end = coordinate.lastIndexOf("@"),
      start = coordinate.indexOf(":");
    return {
      id,
      ecosystem: coordinate.slice(0, start),
      name: coordinate.slice(start + 1, end),
      version: coordinate.slice(end + 1),
      language,
      alias: coordinate + "#" + encodeURIComponent(JSON.stringify(JSON.parse(identity)[1])),
    };
  });
  return createDatabase({
    ecosystem: "npm",
    language: "typescript",
    packages: releases.map((row) => row.name),
    async releases(name) {
      return releases.filter((r) => r.name === name).map(({ id, ...r }) => r);
    },
    async load({ alias }) {
      const { id } = releases.find((r) => r.alias === alias);
      const { navigation } = sql.prepare("SELECT navigation FROM grain_v1_packages WHERE id=?").get(id);
      const body = sql.prepare("SELECT body FROM grain_v1_declarations WHERE package=? AND pos=?");
      const view = indexPackage(navigation, (i) => [JSON.parse(body.get(id, i).body)]);
      return { ...view, metadata: view.meta.extensions?.["grain.npm"] };
    },
  });
}

export function database(sql, { owned = false, readOnly = false } = {}) {
  if (!readOnly) atomic(sql, () => sql.exec(schema));
  // A read-only database created before these indexes shipped is still usable.
  const indexed =
    !readOnly ||
    !!sql.prepare("SELECT 1 FROM sqlite_schema WHERE type='index' AND name='grain_v1_summaries'").get();
  let closed = false;
  function check(write = false) {
    if (closed) throw Error("Database closed");
    if (write && readOnly) throw Error("Database is read-only");
  }
  function reader(snapshot) {
    async function all(statement) {
      check();
      return statement?.selection
        ? read(sql, statement, snapshot, indexed)
        : catalog(sql, snapshot).all(statement);
    }
    return {
      package: packageQuery,
      all,
      async get(query) {
        check();
        return query.selection ? (await all(query))[0] : catalog(sql, snapshot).get(query);
      },
      async batch(queries) {
        return Promise.all(queries.map((q) => this.get(q)));
      },
    };
  }
  return {
    ...reader(),
    async save(model) {
      check(true);
      const prepared = await prepareModel(model);
      check(true);
      atomic(sql, () => {
        for (const entry of prepared) put(sql, entry);
      });
    },
    pin(name, coordinates) {
      check(true);
      if (!name?.trim() || !coordinates?.length) throw Error("Specify a name and stored package coordinates");
      atomic(sql, () => {
        if (sql.prepare("SELECT 1 FROM grain_v1_pins WHERE name=?").get(name))
          throw Error("Snapshot already exists");
        for (const spec of new Set(coordinates)) {
          const key = coordinate(spec);
          if (!sql.prepare("SELECT 1 FROM grain_v1_packages WHERE coordinate=?").get(key))
            throw Error("Unknown package " + key);
          sql
            .prepare("INSERT INTO grain_v1_pins SELECT ?,id FROM grain_v1_packages WHERE coordinate=?")
            .run(name, key);
        }
      });
    },
    snapshots() {
      check();
      return sql
        .prepare(
          "SELECT DISTINCT s.name,p.coordinate FROM grain_v1_pins s JOIN grain_v1_packages p ON p.id=s.package ORDER BY s.name,p.coordinate",
        )
        .all();
    },
    snapshot(name) {
      check();
      if (!sql.prepare("SELECT 1 FROM grain_v1_pins WHERE name=?").get(name)) throw Error("Unknown snapshot");
      return reader(name);
    },
    unpin(name) {
      check(true);
      sql.prepare("DELETE FROM grain_v1_pins WHERE name=?").run(name);
    },
    remove(spec) {
      check(true);
      const key = coordinate(spec);
      atomic(sql, () => {
        const ids = "SELECT id FROM grain_v1_packages WHERE coordinate=?";
        if (sql.prepare("SELECT 1 FROM grain_v1_pins WHERE package IN (" + ids + ")").get(key))
          throw Error("Package is pinned by a snapshot");
        for (const table of ["grain_v1_exports", "grain_v1_declarations"])
          sql.prepare("DELETE FROM " + table + " WHERE package IN (" + ids + ")").run(key);
        sql.prepare("DELETE FROM grain_v1_packages WHERE coordinate=?").run(key);
      });
    },
    close() {
      if (!closed && owned) sql.close();
      closed = true;
    },
  };
}
