import { indexPackage } from "@graindoc/crawler";
import { createDatabase } from "@graindoc/crawler/aql";
import { prepareModel } from "./prepare.mjs";
import { coordinate, packageQuery, project, validateQuery } from "./selection.mjs";

// Only Grain-owned tables are touched. No PRAGMA changes, implicit migrations or connection ownership.
const schema = `
CREATE TABLE IF NOT EXISTS grain_v1_packages (
  id INTEGER PRIMARY KEY, coordinate TEXT NOT NULL, identity TEXT NOT NULL UNIQUE,
  fingerprint TEXT NOT NULL, language TEXT NOT NULL, navigation TEXT NOT NULL, size INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS grain_v1_coordinates ON grain_v1_packages(coordinate);
CREATE TABLE IF NOT EXISTS grain_v1_declarations (
  package INTEGER, id TEXT, pos INTEGER, name TEXT, kind TEXT, overload INTEGER, body TEXT,
  PRIMARY KEY(package,id), UNIQUE(package,pos)
);
CREATE TABLE IF NOT EXISTS grain_v1_exports (
  package INTEGER, path TEXT, parent TEXT, entry TEXT, conditions TEXT,
  binding TEXT, declaration TEXT, pos INTEGER, PRIMARY KEY(package,pos)
);
CREATE INDEX IF NOT EXISTS grain_v1_paths ON grain_v1_exports(package,entry,path);
CREATE INDEX IF NOT EXISTS grain_v1_parents ON grain_v1_exports(package,entry,parent);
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

function read(sql, statement, snapshot) {
  const q = validateQuery(statement);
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
  // Walk only validated field names. Indexed fields need no JSON. A leaf like signature.text
  // can be read directly, even when the full signature has thousands of linked references.
  const fields = q.fields.declarations;
  const columns = ["p.id AS pkg", "e.path", "e.binding", "e.entry", "e.conditions"];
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
  const rows = sql
    .prepare(
      `SELECT ${columns.join(",")} FROM grain_v1_packages p
    JOIN grain_v1_exports e ON p.id=e.package
    ${fields ? "JOIN grain_v1_declarations d ON d.package=p.id AND d.id=e.declaration" : ""}
    WHERE ${where.join(" AND ")} ORDER BY p.id,e.pos`,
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
    if (fields) {
      const item = {};
      for (const assign of decode) assign(row, item);
      groups.get(key).declarations.push(item);
    }
  }
  return Array.from(groups.values(), (group) => project(group, q.fields));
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
  let closed = false;
  function check(write = false) {
    if (closed) throw Error("Database closed");
    if (write && readOnly) throw Error("Database is read-only");
  }
  function reader(snapshot) {
    async function all(statement) {
      check();
      return statement?.selection ? read(sql, statement, snapshot) : catalog(sql, snapshot).all(statement);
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
