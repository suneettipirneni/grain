import { sqlite } from "@graindoc/client/browser";
import initSqlJs from "sql.js";

type SQL = Parameters<typeof sqlite>[1];
let engine: Promise<SQL> | undefined;

export async function open(name: string, key: string, _write: boolean, sql?: SQL) {
  if (sql) return sqlite(name + ":" + key, sql);
  engine ??= initSqlJs({
    locateFile: () => new URL("./sql-wasm.wasm", import.meta.url).href,
  }).catch((error) => {
    engine = undefined;
    throw error;
  });
  return sqlite(name + ":" + key, await engine);
}
