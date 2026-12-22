import type {
  EntryPoint, ExcerptOptions, Event, Export, FragmentManifest, InheritedMember, Package, PackageId, PackageMeta, Reference, Release,
  Signature, Symbol, SymbolId, SymbolSummary, TypeExpression, TypeReference,
} from "@graindoc/model";

export interface ExportEntry {
  package: Package;
  export: Export;
  symbol?: Symbol;
  release: Release;
}

export interface CrawlOptions {
  minimumRelease?: Release;
  entryPoint?: EntryPoint;
}

export interface WalkOptions extends CrawlOptions {
  maxDepth?: number;
}

export interface ResolvedTypeReference extends TypeReference {
  symbol?: Symbol;
}

export interface ResolvedType {
  parts: Array<{ text: string; targets: ResolvedTypeReference[] }>;
  unpositioned: ResolvedTypeReference[];
}

export interface Crawler {
  resolveExcerpt(id: string | PackageId, excerpt: string | TypeExpression | Signature, options?: CrawlOptions & ExcerptOptions): ResolvedType;
  symbolsInExcerpt(id: string | PackageId, excerpt: string | TypeExpression | Signature, options?: CrawlOptions & ExcerptOptions): Symbol[];
  packages(): IterableIterator<Package>;
  package(id: string | PackageId): Package | undefined;
  symbol(id: SymbolId): Symbol | undefined;
  resolve(reference: Reference): Symbol | undefined;
  resolveType(expression: TypeExpression): ResolvedType;
  resolveSignature(signature: Symbol["signature"]): ResolvedType;
  entryPoints(id: string | PackageId, options?: Pick<CrawlOptions, "minimumRelease">): EntryPoint[];
  inheritedMembers(id: SymbolId): Array<{ member: InheritedMember; symbol?: Symbol }>;
  events(id: SymbolId): Array<{ event: Event; symbol?: Symbol }>;
  lookup(id: string | PackageId, path: readonly string[], options?: CrawlOptions): ExportEntry[];
  children(id: string | PackageId, path?: readonly string[], options?: CrawlOptions): ExportEntry[];
  exportsOf(symbol: SymbolId, options?: CrawlOptions): ExportEntry[];
  walk(id: string | PackageId, options?: WalkOptions): IterableIterator<ExportEntry>;
}

export function createCrawler(input: unknown): Crawler;

export interface FragmentExport {
  export: Export;
  release: Release;
  symbol?: SymbolSummary;
}

export interface FragmentTypeView {
  parts: Array<{ text: string; targets: Array<TypeReference & { symbol?: SymbolSummary }> }>;
  unpositioned: Array<TypeReference & { symbol?: SymbolSummary }>;
}

export interface FragmentPackage {
  /** Resolve one public export without fetching its declaration. Use lookup for ambiguous paths. */
  resolve(path: string | readonly string[], options?: CrawlOptions & { kind?: string; overload?: number }): SymbolNode | undefined;
  resolveExcerpt(excerpt: string | TypeExpression | Signature, options?: CrawlOptions & ExcerptOptions): FragmentTypeView;
  symbolsInExcerpt(excerpt: string | TypeExpression | Signature, options?: CrawlOptions & ExcerptOptions): SymbolSummary[];
  meta: PackageMeta;
  entryPoints(options?: Pick<CrawlOptions, "minimumRelease">): EntryPoint[];
  lookup(path: readonly string[], options?: CrawlOptions): FragmentExport[];
  children(path?: readonly string[], options?: CrawlOptions): FragmentExport[];
  walk(options?: WalkOptions): IterableIterator<FragmentExport>;
  exportsOf(id: SymbolId, options?: CrawlOptions): FragmentExport[];
  summary(id: SymbolId): SymbolSummary | undefined;
  membersOf(id: SymbolId): SymbolSummary[];
  symbol(id: SymbolId): Promise<Symbol | undefined>;
  resolveType(expression: TypeExpression): FragmentTypeView;
  resolveSignature(signature: Signature): FragmentTypeView;
}

export interface FragmentCrawler {
  packages(): IterableIterator<FragmentManifest["packages"][number]>;
  prefetch(id: string | PackageId, path: readonly string[]): Promise<void>;
  openPackage(id: string | PackageId): Promise<FragmentPackage | undefined>;
  /** A scoped view is a partial index for a declaration family and its references. */
  openRoute(id: string | PackageId, path: readonly string[]): Promise<{ package: FragmentPackage; scoped: boolean } | undefined>;
  openOverview(id: string | PackageId): Promise<{ package: FragmentPackage; scoped: boolean } | undefined>;
}

export function createFragmentCrawler(
  input: unknown,
  load: (relativePath: string, allowMissing?: boolean) => Promise<unknown>,
): FragmentCrawler;

export interface SymbolNode {
  readonly id: SymbolId;
  readonly name: string;
  readonly kind: Symbol["kind"];
  readonly summary: SymbolSummary | Symbol;
  readonly parent: this | undefined;
  readonly children: this[];
  /** Containing declarations, nearest first. */
  ancestors(): IterableIterator<this>;
  /** Depth-first traversal including this node. */
  walk(): IterableIterator<this>;
  /** Local class ancestry, using a synchronous or Suspense-aware reader. */
  bases(read: (node: this) => Symbol | undefined): IterableIterator<this>;
}

export interface DeclarationNode extends SymbolNode {
  readonly declaration: Symbol;
  readonly signature: Symbol["signature"];
  readonly documentation: Symbol["documentation"];
}

export interface PackageIndex extends Omit<FragmentPackage, "resolve" | "symbol"> {
  resolve(...args: Parameters<FragmentPackage["resolve"]>): DeclarationNode | undefined;
  declaration(id: SymbolId): Symbol | undefined;
}

export function indexPackage(metadata: unknown, read: (index: number) => unknown,
  options?: { mode?: "lazy" | "eager" }): PackageIndex;

export interface SymbolTree<Node extends SymbolNode = SymbolNode> {
  readonly roots: Node[];
  get(id: SymbolId): Node | undefined;
}

export function symbolTree(source: PackageIndex | Crawler): SymbolTree<DeclarationNode>;

export function symbolTree(source: FragmentPackage | Crawler): SymbolTree;
export function baseClass(owner?: Symbol): SymbolId | undefined;
export function methodKey(method: Symbol): string;
export function canOverride(member: Pick<SymbolSummary, "kind" | "visibility" | "hidden">): boolean;

/** Open one package. Declaration chunks are read on demand by zero-based index. */
export function createPackageView(metadata: unknown, load: (index: number) => unknown): FragmentPackage;

type FilterField = Exclude<keyof SymbolSummary, "path" | "chunk">;

export interface SymbolQuery {
  membersOf(...args: Parameters<PackageIndex["resolve"]>): SymbolQuery;
  where<K extends FilterField>(field: K, value: SymbolSummary[K]): SymbolQuery;
  orderBy(field: "name" | "kind" | "id" | "visibility" | "release", direction?: "asc" | "desc"): SymbolQuery;
  limit(count: number): SymbolQuery;
  select<K extends keyof Symbol>(first: K, ...rest: K[]): {
    run(view: PackageIndex): Pick<Symbol, K>[];
    run(view: FragmentPackage): Promise<Pick<Symbol, K>[]>;
  };
}

export const symbols: SymbolQuery;
