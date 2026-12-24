import { DurableObject } from "cloudflare:workers";
import type { PackageDatabase as SQLite, connectDatabase } from "@graindoc/server/sqlite";

export declare const compiler: string;
export declare class PackageDatabase extends DurableObject {
  query: SQLite["query"];
}
export declare function openDatabase(site: Parameters<typeof connectDatabase>[0]): ReturnType<typeof connectDatabase>;
