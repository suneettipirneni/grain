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
