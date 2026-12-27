import { sqlite } from "@graindoc/client/browser";
import initSqlJs from "sql.js";
import { once } from "./once.js";

type SQL = Parameters<typeof sqlite>[1];
const engine = once(() => initSqlJs({
  locateFile: () => new URL("./sql-wasm.wasm", import.meta.url).href,
}));

export async function open(name: string, key: string, _write: boolean, sql?: SQL) {
  if (sql) return sqlite(name + ":" + key, sql);
  return sqlite(name + ":" + key, await engine());
}
