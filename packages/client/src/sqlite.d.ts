import type { Database, SQLiteConnection } from "@graindoc/client/database";
export function sqlite(input: string | SQLiteConnection, options?: { readOnly?: boolean }): Promise<Database>;
