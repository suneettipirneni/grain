import type { Query } from "@graindoc/client/database";
export type SessionState = [string, unknown[]][];
export interface Session {
  preload<Row>(query: Query<Row>): Promise<Row[]>;
  /** Restart a failed read without invalidating other queries or duplicating in-flight work. */
  retry<Row>(query: Query<Row>): Promise<Row[]>;
  read<Row>(query: Query<Row>): Row[];
  dehydrate(): SessionState;
  clear(): void;
}
export function createSession(
  reader: { all<Row>(query: Query<Row>): Promise<Row[]> },
  initial?: SessionState,
): Session;
