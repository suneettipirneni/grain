import type { Storage } from "@graindoc/crawler/aql/storage";
import type { Query } from "./database.mjs";

/** Execute a trusted selection on one indexed Grain registry snapshot. */
export function hostedReader(storage: Storage): <Row>(key: string, query: Query<Row>) => Promise<Row[]>;
