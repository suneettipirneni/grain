import type { Query, Reader } from "@graindoc/client/database";
type Operations = Record<string, Query<unknown>>;
export function serveQueries(reader: Reader, operations: Operations): (request: Request) => Promise<Response>;
export function remote(
  url: string | URL,
  operations: Operations,
  fetcher?: (url: URL) => Promise<Response>,
): {
  package: Reader["package"];
  all<Row>(query: Query<Row>): Promise<Row[]>;
};
