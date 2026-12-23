export * from "@graindoc/aql";
import { createConnection } from "./connection.mjs";
import { execute } from "./execute.mjs";

export function connect() {
  return createConnection(execute);
}
export { createDatabase } from "./database.mjs";
