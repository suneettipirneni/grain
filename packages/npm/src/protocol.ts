import type { EntryPoint, PackageId, PackageMeta } from "@graindoc/model";

export type Job = { key: string; id: PackageId; point?: EntryPoint };
export interface NpmResult {
  details: { description?: string; homepage?: string; repository?: string; license?: string };
  graph: { dependencies: { from: PackageId; to: PackageId; alias: string }[] };
  meta?: PackageMeta;
  chunks?: string[];
  message?: string;
}
export type Reply = { key: string; value?: NpmResult; reset?: boolean; error?: string };
