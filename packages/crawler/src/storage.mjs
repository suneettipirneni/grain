import { catalogDatabase } from "./database.mjs";
import { execute } from "./execute.mjs";
import { relations, exportRows } from "./relations.mjs";
import { storageQuery } from "./sqlite-query.mjs";

// Each snapshot is indexed once. A host upgrading from payload-only storage can
// build these relations without fetching the original archive again.
function populate(storage, snapshot, view) {
  const { sql } = storage;
  const { meta } = view;
  const { primary, bindings } = relations(meta.symbols, view.declaration?.bind(view));
  const symbols = meta.symbols.map((row) => ({ ...row, symbolId: primary.get(row.id) }));
  const identity = { ...meta.id, language: meta.language, metadata: view.metadata };
  storage.transactionSync(() => {
    sql.exec(`CREATE TABLE IF NOT EXISTS aql_bindings(snapshot INTEGER, pos INTEGER, id TEXT, name TEXT,path TEXT,parentId TEXT,PRIMARY KEY(snapshot,id));
      CREATE TABLE IF NOT EXISTS aql_api_exports(snapshot INTEGER,pos INTEGER,symbolId TEXT,path TEXT,entryPoint TEXT,conditions TEXT,release TEXT,PRIMARY KEY(snapshot,pos));
      CREATE INDEX IF NOT EXISTS aql_paths ON aql_api_exports(snapshot,path,entryPoint);
      CREATE TABLE IF NOT EXISTS aql_symbols(snapshot INTEGER,pos INTEGER,id TEXT,name TEXT,kind TEXT,path TEXT,parent TEXT,visibility TEXT,release TEXT,hidden INTEGER,overload INTEGER,symbolId TEXT,PRIMARY KEY(snapshot,id));
      CREATE INDEX IF NOT EXISTS aql_binding ON aql_symbols(snapshot,symbolId);
      CREATE INDEX IF NOT EXISTS aql_parent ON aql_symbols(snapshot,parent);`);
    function insert(table, columns, rows) {
      const values = columns.map((key) => "value->>'$." + key + "'").join(",");
      for (let i = 0; i < rows.length; i += 256)
        sql.exec(
          "INSERT INTO " + table + " SELECT ?,?+key," + values + " FROM json_each(?)",
          snapshot,
          i,
          JSON.stringify(rows.slice(i, i + 256)),
        );
    }
    insert("aql_bindings", ["id", "name", "path", "parentId"], [...bindings.values()]);
    insert(
      "aql_api_exports",
      ["symbolId", "path", "entryPoint", "conditions", "release"],
      [...exportRows(view, primary)],
    );
    insert(
      "aql_symbols",
      ["id", "name", "kind", "path", "parent", "visibility", "release", "hidden", "overload", "symbolId"],
      symbols,
    );
    sql.exec("INSERT INTO aql_packages VALUES(?,?)", snapshot, JSON.stringify(identity));
  });
  return identity;
}

export function openStorage(storage, key, view) {
  const { sql } = storage;
  sql.exec("CREATE TABLE IF NOT EXISTS aql_packages(snapshot INTEGER PRIMARY KEY, identity TEXT NOT NULL)");
  const { snapshot, identity: stored } = sql
    .exec(
      "SELECT id AS snapshot,identity FROM releases LEFT JOIN aql_packages ON aql_packages.snapshot=releases.id WHERE key=?",
      key,
    )
    .one();
  const { metadata, ...identity } = stored ? JSON.parse(stored) : populate(storage, snapshot, view());
  return {
    identity,
    metadata,
    query(plan, count) {
      const owner = plan.owner;
      const parent = owner && view().resolve(owner.path, owner.options);
      if (owner && !parent) return [];
      return storageQuery(sql, snapshot, plan, count, parent?.id);
    },
    readRow: decodeBody,
    close() {},
  };
}

// Discover only partitions allowed by package name and alias. Version and
// ordering use the resolved identity, including for moving tags.
export function connectStorage(partitions, open) {
  return catalogDatabase(async sides => {
    const wanted = new Set();
    for (const side of sides) {
      const scope = side.packages ? side : side.scope;
      const filters = scope.filters.filter(({ column }) => column.key === "name" || column.key === "alias");
      for (const source of execute(partitions, { filters }, Infinity)) wanted.add(source);
    }
    return Promise.all([...wanted].map(async partition => {
      const { identity, metadata, query } = await open(partition);
      return [partition.alias, { identity, metadata, query, readRow: decodeBody }];
    }));
  });
}

function decodeBody(row) {
  if (!row.body) return row;
  const body = JSON.parse(row.body);
  if (row.symbolId != null) body.symbolId = row.symbolId;
  return body;
}
