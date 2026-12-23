export * from "@graindoc/aql";
import type { Statement } from "@graindoc/aql";
import type { SQLiteSource } from "@graindoc/crawler/aql/sqlite";
import type { PackageIndex, FragmentPackage } from "@graindoc/crawler";

export interface Connection {
  attach(source: PackageIndex | FragmentPackage | SQLiteSource, name?: string): void;
  detach(name?: string): void;
  all<Row>(query: Statement<Row>, name?: string): Promise<Row[]>;
  get<Row>(query: Statement<Row>, name?: string): Promise<Row | undefined>;
  close(): void;
}
export function connect(): Connection;

import type { PackageRow } from "@graindoc/aql";

export interface Database {
  all<Row>(query: Statement<Row>): Promise<Row[]>;
  get<Row>(query: Statement<Row>): Promise<Row | undefined>;
  /** Execute get for each statement in order, sharing discovery and source reads. */
  batch<Row>(queries: readonly Statement<Row>[]): Promise<(Row | undefined)[]>;
}

export function createDatabase(catalog: {
  packages: readonly string[];
  ecosystem: PackageRow["ecosystem"];
  language: string;
  releases(name: string): Promise<readonly Pick<PackageRow, "name" | "version" | "alias">[]>;
  load(release: PackageRow): Promise<PackageIndex | FragmentPackage | SQLiteSource>;
}): Database;
