import type { PackageId, Symbol as Declaration } from "@graindoc/model";
import type { typeView } from "@graindoc/wasm";

/** A single saved package, already scoped to the caller's entry and release policy. */
export interface StoredReader {
  getPackage(): Promise<{ id: PackageId; language: string } | undefined>;
  getDeclarations(ids: readonly string[], options: { select: true }): Promise<(Declaration | null)[]>;
  getChildren(parents: readonly string[], options: { select: true; limit: number }): Promise<Declaration[]>;
}

export function storedTypeView(
  reader: StoredReader,
  id: string,
  options?: { mode?: "expand" | "simplify"; depth?: number; signal?: AbortSignal },
): ReturnType<typeof typeView>;
