import type {
  EntryPoint, ExcerptOptions, Event, Export, InheritedMember, Package, PackageId, PackageMeta, Reference, Release,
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

export interface PackageExport {
  export: Export;
  release: Release;
  symbol?: SymbolSummary;
}

export interface PackageTypeView {
  parts: Array<{ text: string; targets: Array<TypeReference & { symbol?: SymbolSummary }> }>;
  unpositioned: Array<TypeReference & { symbol?: SymbolSummary }>;
}

export interface PackageView {
  /** Resolve one public export without fetching its declaration. Use lookup for ambiguous paths. */
  resolve(path: string | readonly string[], options?: CrawlOptions & { kind?: string; overload?: number }): SymbolNode | undefined;
  resolveExcerpt(excerpt: string | TypeExpression | Signature, options?: CrawlOptions & ExcerptOptions): PackageTypeView;
  symbolsInExcerpt(excerpt: string | TypeExpression | Signature, options?: CrawlOptions & ExcerptOptions): SymbolSummary[];
  meta: PackageMeta;
  entryPoints(options?: Pick<CrawlOptions, "minimumRelease">): EntryPoint[];
  lookup(path: readonly string[], options?: CrawlOptions): PackageExport[];
  children(path?: readonly string[], options?: CrawlOptions): PackageExport[];
  walk(options?: WalkOptions): IterableIterator<PackageExport>;
  exportsOf(id: SymbolId, options?: CrawlOptions): PackageExport[];
  summary(id: SymbolId): SymbolSummary | undefined;
  membersOf(id: SymbolId): SymbolSummary[];
  symbol(id: SymbolId): Promise<Symbol | undefined>;
  resolveType(expression: TypeExpression): PackageTypeView;
  resolveSignature(signature: Signature): PackageTypeView;
}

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

export interface PackageIndex extends Omit<PackageView, "resolve" | "symbol"> {
  resolve(...args: Parameters<PackageView["resolve"]>): DeclarationNode | undefined;
  declaration(id: SymbolId): Symbol | undefined;
}

export function indexPackage(metadata: PackageMeta | string, read: (id: string) => Symbol | undefined): PackageIndex;

export interface SymbolTree<Node extends SymbolNode = SymbolNode> {
  readonly roots: Node[];
  get(id: SymbolId): Node | undefined;
}

export function symbolTree(source: PackageIndex | Crawler): SymbolTree<DeclarationNode>;

export function symbolTree(source: PackageView | Crawler): SymbolTree;
export function baseClass(owner?: Symbol): SymbolId | undefined;
export function methodKey(method: Symbol): string;
export function canOverride(member: Pick<SymbolSummary, "kind" | "visibility" | "hidden">): boolean;

/** Open one package. Read each declaration by its opaque ID. */
export function createPackageView(metadata: PackageMeta | string, load: (id: string) => Symbol | undefined | Promise<Symbol | undefined>): PackageView;
