import type { Reader } from "@graindoc/client/database";
import type { EntryPoint } from "@graindoc/model";
type GuideRef = { file: string; line: number; alias: string; path: string[] };
type Catalog = Record<string, string | { package: string; entry?: EntryPoint | string }>;
type Status = "found" | "missing" | "ambiguous" | "unmapped";
export function references(file: string, text: string): GuideRef[];
export function checkReferences(
  db: Reader,
  refs: GuideRef[],
  candidate: Catalog,
  baseline?: Catalog,
): Promise<(GuideRef & { status: Status; previous?: Status })[]>;
