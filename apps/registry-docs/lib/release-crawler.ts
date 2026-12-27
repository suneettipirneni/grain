import { packageReader, packageView } from "@graindoc/client/helpers";
import { database } from "@graindoc/client/database";
import { parseApiModel, packageCoordinate, type PackageId } from "@graindoc/model";
import { DatabaseSync } from "node:sqlite";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Release } from "./types.ts";

// Build in the private staging directory. The caller publishes the database
// only after both the AQL import and the dependency graph have succeeded.
export async function saveRelease(directory: string) {
  const model = parseApiModel(await readFile(join(directory, "model.json"), "utf8"));
  // The CLI records every advertised subpath even when this extraction
  // covers just one. Preserve that inventory for the entry picker and
  // the declaration-provider identity for links into @types packages.
  for (const pkg of model.packages) {
    const registry = pkg.extensions?.registry as { entry_points?: unknown; declarations?: unknown } | undefined;
    if (pkg.id.ecosystem === "npm" && registry && !pkg.extensions?.["grain.npm"]) {
      pkg.extensions = { ...pkg.extensions, "grain.npm": {
        points: registry.entry_points, declarations: registry.declarations, dependencies: {}, details: {},
      } };
    }
  }
  const graph = await readFile(join(directory, "dependencies.json"), "utf8");
  const sql = new DatabaseSync(join(directory, "api.sqlite"));
  try {
    await database(sql).save(model);
    sql.exec("CREATE TABLE graph (body TEXT NOT NULL CHECK(json_valid(body)))");
    sql.prepare("INSERT INTO graph VALUES (?)").run(graph);
  } finally {
    sql.close();
  }
}

async function open(file: string, id: PackageId): Promise<Release> {
  async function read<T>(run: (sql: DatabaseSync) => Promise<T>) {
    const sql = new DatabaseSync(file, { readOnly: true });
    try {
      return await run(sql);
    } finally {
      sql.close();
    }
  }
  const reader = (sql: DatabaseSync) => packageReader(database(sql, { readOnly: true }), id);
  return read(async sql => {
    const index = await reader(sql).getPackageIndex();
    if (!index) throw Error("The generated model is missing the requested release.");
    const graph = JSON.parse(String(sql.prepare("SELECT body FROM graph").get()?.body));
    const view = packageView(index, { getDeclaration: key => read(sql => reader(sql).getDeclaration(key)) });
    return { id, view, graph };
  });
}

// Cache navigation only. Each entry owns its expiry and a failed load can
// never evict a more recent version of the same database.
export function releaseCrawlerCache(maxBytes = 128 * 1024 * 1024) {
  type Entry = { revision: string; bytes: number; expiry: NodeJS.Timeout; value: Promise<Release> };
  const entries = new Map<string, Entry>();
  let bytes = 0;
  function discard(key: string) {
    const item = entries.get(key);
    if (!item) return;
    clearTimeout(item.expiry);
    entries.delete(key);
    bytes -= item.bytes;
  }
  return async (directory: string, id: PackageId) => {
    const file = join(directory, "api.sqlite");
    const key = file + ":" + packageCoordinate(id);
    const info = await stat(file).catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!info) { discard(key); return undefined; }
    const revision = [info.ino, info.size, info.mtimeMs].join("/");
    const hit = entries.get(key);
    if (hit?.revision === revision) {
      entries.delete(key);
      entries.set(key, hit);
      hit.expiry.refresh();
      return hit.value;
    }
    discard(key);
    const value = open(file, id);
    if (info.size <= maxBytes) {
      const expire = () => { if (entries.get(key)?.value === value) discard(key); };
      entries.set(key, { revision, bytes: info.size, value, expiry: setTimeout(expire, 60_000).unref() });
      bytes += info.size;
      while (bytes > maxBytes) discard(entries.keys().next().value!);
      value.catch(expire);
    }
    return value;
  };
}
