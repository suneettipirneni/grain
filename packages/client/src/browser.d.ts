import type { Database } from "@graindoc/client/database";
export type BrowserDatabase = {
  [K in keyof Database]: K extends "remove" | "pin" | "unpin" | "close"
    ? (...args: Parameters<Database[K]>) => Promise<void>
    : Database[K];
} & { export(): Uint8Array };
export function sqlite(
  name: string,
  SQL: { Database: new (bytes?: Uint8Array) => unknown },
): Promise<BrowserDatabase>;
