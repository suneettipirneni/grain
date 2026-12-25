import { DatabaseSync } from "node:sqlite";
import { database } from "./store/storage.mjs";

export async function sqlite(input, { readOnly = false } = {}) {
  if (typeof input !== "string") return database(input, { readOnly });
  const sql = new DatabaseSync(input, { readOnly });
  try {
    return database(sql, { owned: true, readOnly });
  } catch (error) {
    sql.close();
    throw error;
  }
}
