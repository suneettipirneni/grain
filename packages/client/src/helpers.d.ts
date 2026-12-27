import type { PackageId, Release, Symbol as Declaration } from "@graindoc/model";
import type {
  Query,
  Reader,
  StoredPackage,
  DeclarationProjection,
  DeclarationSelection,
  ExactDeclarationSelection,
} from "@graindoc/client/database";

type Source = { package: Reader["package"]; all<Row>(query: Query<Row>): Promise<Row[]> };
type Options = { entryPoint?: Parameters<Reader["package"]>[1]; minimumRelease?: Release };
type Route = { symbolId: string; path: string[]; entryPoint: string; conditions: string[]; release: Release };
export type DeclarationSummary = Pick<
  Declaration,
  "id" | "name" | "path" | "parent" | "kind" | "visibility" | "release" | "overload"
> & { symbolId: string };
export interface StoredPackageIndex {
  pkg: PackageId & { metadata?: StoredPackage["metadata"] };
  language: string;
  entries: StoredPackage["entries"];
  entryPoint?: import("@graindoc/model").EntryPoint;
  exports: Route[];
  declarations: DeclarationSummary[];
}

import type { Article, ArticleInput, Navigation, Preview, StoredDeclaration } from "./reference/types.js";
export type { Ancestor, Article, ArticleChoice, ArticleInput, ArticleMember, Navigation, Preview, StoredDeclaration } from "./reference/types.js";

/** Navigate an index without I/O. Optionally reuse an article and load linked declarations by ID. */
export function packageView(index: StoredPackageIndex, options?: {
  article?: Article;
  getDeclaration?: (id: string) => Promise<Declaration | undefined>;
}): Navigation;

export const previewPageSize: 48;

export interface PackageReader {
  /** A public export or scoped ID with choices, members and public link targets. Missing returns undefined. */
  getArticle(input: ArticleInput): Promise<Article | undefined>;
  /** Up to 48 compact signature previews. Preserves duplicates and missing slots. */
  getPreviews(ids: readonly string[]): Promise<(Preview | null)[]>;
  /** Metadata only. Multiple saved variants require a narrower scope. */
  getPackage(): Promise<StoredPackage | undefined>;
  /** All navigation summaries in scope. Defaults to all saved entries, without declaration bodies. */
  getPackageIndex(): Promise<StoredPackageIndex | undefined>;
  /** All public binding groups and overload candidates for an exact path. */
  findExports(path: readonly string[]): Promise<
    (Route & {
      declarations: Pick<DeclarationSummary, "id" | "symbolId" | "kind" | "overload">[];
    })[]
  >;
  /** Public paths and aliases in export order. */
  getExportPaths(ids: readonly string[]): Promise<(Route & { declarations: { id: string }[] })[]>;
  /** Complete stored symbol, or undefined for an absent or inaccessible declaration. */
  getDeclaration(id: string): Promise<StoredDeclaration | undefined>;
  /** Ordered summaries, preserving duplicates and null slots. */
  getDeclarations(ids: readonly string[]): Promise<(DeclarationSummary | null)[]>;
  getDeclarations(ids: readonly string[], options: { select: true }): Promise<(Declaration | null)[]>;
  getDeclarations<const S extends DeclarationSelection>(
    ids: readonly string[],
    options: { select: ExactDeclarationSelection<S> },
  ): Promise<(DeclarationProjection<S> | null)[]>;
  /** Immediate owned declarations in model order. */
  getChildren(
    parent: string | readonly string[],
    options?: { limit?: number; select?: never },
  ): Promise<DeclarationSummary[]>;
  getChildren(
    parent: string | readonly string[],
    options: { limit?: number; select: true },
  ): Promise<Declaration[]>;
  getChildren<const S extends DeclarationSelection>(
    parent: string | readonly string[],
    options: { limit?: number; select: ExactDeclarationSelection<S> },
  ): Promise<DeclarationProjection<S>[]>;
  /** Unique local signature targets in excerpt order, then any remaining signature references. */
  getSignatureTargets(
    signature: Pick<Declaration["signature"], "excerpt_references" | "references">,
  ): Promise<DeclarationSummary[]>;
  /** Lexical owners, nearest first. This follows parent IDs, not class inheritance. Stops at inaccessible parents and cycles. Defaults to 32 steps. */
  getAncestors(id: string, options?: { maxDepth?: number }): Promise<DeclarationSummary[]>;
}

/** No I/O until a method is called. The caller retains ownership of the reader.
 * All methods default to all saved entries. Pass entryPoint: "." for the root only.
 * minimumRelease applies to declarations and the index. Link lookups remain public. */
export function packageReader(db: Source, pkg: string | PackageId, options?: Options): PackageReader;
