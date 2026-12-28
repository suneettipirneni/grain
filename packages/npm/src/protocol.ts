import type { Plan } from "@graindoc/aql";
import type { Release } from "@graindoc/model";
import type { NpmPackage } from "./database.js";
import type { storedReader } from "./reader.js";

export type StoreOptions = { name: string; minimumRelease?: Release };
export type Store = ReturnType<typeof storedReader>;
export type StoreRequest = {
  [K in keyof Store]: { method: K; args: Parameters<Store[K]> }
}[keyof Store];
export type QueryRequest = { packages: readonly NpmPackage[] } & (
  | { method: "get" | "all"; plans: readonly [Plan] }
  | { method: "batch"; plans: readonly Plan[] }
);
export type Request = QueryRequest | { store: StoreOptions; request: StoreRequest };
export type Job = Request & { key: string };
export type Reply = { key: string; reset: boolean } & (
  | { value: unknown; error?: never }
  | { error: string; value?: never }
);
