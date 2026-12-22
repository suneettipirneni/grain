import type { PackageIndex } from "@graindoc/crawler";

declare const sqlite: unique symbol;
export interface SQLiteSource {
  readonly [sqlite]: true;
  close(): void;
}

/** Write one immutable package snapshot to a new file. */
export function writeSQLite(view: PackageIndex, path: string): void;
/** Attach a read-only snapshot. Defaults to native SQLite execution. The caller owns the file handle. */
export function openSQLite(path: string, options?: { engine?: "sqlite" | "js" }): SQLiteSource;
