import type { Plan } from "@graindoc/aql";
import type { NpmPackage } from "./database.js";

export type Job = {
  key: string;
  packages: readonly NpmPackage[];
  method: "get" | "all" | "batch";
  plans: readonly Plan[];
};
export type Reply = { key: string; value?: unknown; error?: string; reset?: boolean };
