import { read } from "./store/read.mjs";
import { withTables } from "./store/surface.mjs";

// Map the registry's immutable AQL tables onto the same reader as local
// saves. Never deserialize the pack, copy bodies or persist a second index.
export function hostedReader({ sql }) {
  // The host keys immutable releases. Keep only the last snapshot's entry
  // list, so following links doesn't rescan all exports for every ID.
  let last;
  return (key, statement) =>
    read((q) => {
      const { id, identity } = sql
        .exec("SELECT id,identity FROM releases JOIN aql_packages ON snapshot=id WHERE key=?", key)
        .one();
      if (!Number.isSafeInteger(id)) throw Error("Unknown registry snapshot");
      const { ecosystem, name, version, language, metadata } = JSON.parse(identity);
      const spec = ecosystem + ":" + name + "@" + version;
      if (q.coordinate !== spec && q.coordinate !== ecosystem + ":" + name + "@latest")
        throw Error("Package coordinate does not match the selected snapshot");
      if (!last)
        sql.exec(
          "CREATE INDEX IF NOT EXISTS aql_routes ON aql_api_exports(snapshot,symbolId,entryPoint,conditions)",
        );
      if (last?.id !== id || last.key !== key) last = { id, key };
      if (q.fields.package || (q.declarations && !q.allEntries)) {
        last.points ??= sql
          .exec("SELECT DISTINCT entryPoint,conditions FROM aql_api_exports WHERE snapshot=?", id)
          .toArray()
          .map((row) => JSON.stringify([row.entryPoint, JSON.parse(row.conditions)]))
          .sort();
      }
      const info = JSON.stringify([spec, last.points ?? []]);
      const navigation = q.fields.package?.metadata
        ? JSON.stringify({ extensions: { "grain.npm": metadata } })
        : null;
      const tables = `
      grain_v1_declarations AS NOT MATERIALIZED (
        SELECT s.snapshot AS package,s.id,s.pos,s.name,s.kind,s.overload,s.parent,s.path,s.symbolId,s.visibility,s.release,s.hidden,
          (SELECT b.body FROM symbols b WHERE b.release=s.snapshot AND b.id=s.id) AS body
        FROM aql_symbols s
        WHERE s.snapshot=${id}),
      routes AS NOT MATERIALIZED (
        SELECT e.snapshot AS package,e.path,json_remove(e.path,'$[#-1]') AS parent,
          e.entryPoint AS entry,e.conditions,e.symbolId AS binding,s.id AS declaration,
          e.pos,s.pos AS declarationPos,e.release,s.release AS level
        FROM aql_api_exports e JOIN aql_symbols s ON s.snapshot=e.snapshot AND s.symbolId=e.symbolId
        WHERE e.snapshot=${id} AND s.visibility='public' AND NOT coalesce(s.hidden,0)),
      grain_v1_exports AS NOT MATERIALIZED (SELECT * FROM routes WHERE level='public' AND release='public')`;
      return {
        routes: "routes",
        routeOrder: ",e.declarationPos",
        parent: "d.parent",
        summaries: true,
        singlePackage: true,
        extended: q.minimumRelease && q.minimumRelease !== "public",
        all(text, params) {
          const n = params.length;
          const pkg = `grain_v1_packages AS (SELECT ${id} AS id, ?${n + 1} AS coordinate,
          ?${n + 2} AS identity, ?${n + 3} AS language, ?${n + 4} AS navigation)`;
          return sql
            .exec(withTables(pkg + "," + tables, text), ...params, q.coordinate, info, language, navigation)
            .toArray();
        },
      };
    }, statement);
}
