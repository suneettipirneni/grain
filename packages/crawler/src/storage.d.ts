import type { PackageMetadata, SelectionPlan, PackageRow } from "@graindoc/aql";
import type { FragmentPackage, PackageIndex } from "@graindoc/crawler";
import type { Database } from "@graindoc/crawler/aql";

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
): {
  identity: Omit<PackageRow, "alias">;
  metadata?: PackageMetadata;
  query(plan: SelectionPlan, count: number): unknown[];
};

export function connectStorage<T extends { name: string; alias: string }>(
  partitions: readonly T[],
  open: (partition: T) => Promise<{
    identity: Omit<PackageRow, "alias">;
    metadata?: PackageMetadata;
    query(plan: SelectionPlan, count: number): Promise<unknown[]>;
  }>,
): Database;
