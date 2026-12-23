import type { PackageMetadata } from "@graindoc/aql";
import type { FragmentPackage, PackageIndex } from "@graindoc/crawler";
import type { SQLiteSource } from "@graindoc/crawler/aql/sqlite";

type Value = string | number | ArrayBuffer | null;
export interface Storage {
  sql: {
    exec<T extends Record<string, Value>>(
      sql: string,
      ...args: Value[]
    ): {
      toArray(): T[];
      one(): T;
      rowsWritten: number;
    };
  };
  transactionSync<T>(write: () => T): T;
}

/** Attach one immutable release from a hosted SQLite store. */
export function openStorage(
  storage: Storage,
  key: string,
  view: () => (FragmentPackage | PackageIndex) & { metadata?: PackageMetadata },
): SQLiteSource;
