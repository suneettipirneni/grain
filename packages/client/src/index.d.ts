import type { CrawlOptions, WalkOptions } from "@graindocs/crawler";
import type {
  EntryPoint, Export, Package, PackageId, Reference, Release,
  Signature, Symbol, SymbolId, SymbolSummary, TypeExpression, TypeReference,
} from "@graindocs/model";

export type PackageCoordinate = string | PackageId;
export type HostedSymbolSummary = Omit<SymbolSummary, "chunk">;

export interface ResolvedSymbolSummary {
  package: PackageId;
  symbol: HostedSymbolSummary;
}

export interface HostedExport {
  export: Export;
  release: Release;
  symbol?: HostedSymbolSummary;
}

export interface HostedTypeReference extends TypeReference {
  symbol?: HostedSymbolSummary;
}

export interface HostedTypeView {
  parts: Array<{ text: string; targets: HostedTypeReference[] }>;
  unpositioned: HostedTypeReference[];
}

export interface HostedPackage {
  meta: Omit<Package, "symbols">;
  entryPoints(options?: Pick<CrawlOptions, "minimumRelease">): EntryPoint[];
  lookup(path: readonly string[], options?: CrawlOptions): HostedExport[];
  children(path?: readonly string[], options?: CrawlOptions): HostedExport[];
  walk(options?: WalkOptions): IterableIterator<HostedExport>;
  exportsOf(id: SymbolId, options?: CrawlOptions): HostedExport[];
  summary(id: SymbolId): HostedSymbolSummary | undefined;
  members(id: SymbolId): HostedSymbolSummary[];
  symbol(id: SymbolId): Promise<Symbol | undefined>;
  resolveType(expression: TypeExpression): HostedTypeView;
  resolveSignature(signature: Signature): HostedTypeView;
}

/** Narrow a public path to a single declaration. */
export interface DeclarationOptions extends CrawlOptions {
  kind?: string;
  overload?: number;
}

export interface HostedDeclaration {
  /** The owning package, possibly scoped to the declaration family. */
  package: HostedPackage;
  symbol: Symbol;
}

export interface GrainClient {
  packages(): Promise<readonly PackageId[]>;
  /** Start likely declaration reads for a public path when the dataset advertises hints. */
  prefetch(pkg: PackageCoordinate, path: readonly string[]): Promise<void>;
  openPackage(id: PackageCoordinate): Promise<HostedPackage | undefined>;
  /** Open a page view. Scoped navigation contains only that declaration family and its links;
   * diagnostics and complete package navigation remain available through openPackage. */
  openRoute(id: PackageCoordinate, path: readonly string[]): Promise<{ package: HostedPackage; scoped: boolean } | undefined>;
  /** Root exports and entry points for a package sidebar, without its members or diagnostics. */
  openOverview(id: PackageCoordinate): Promise<{ package: HostedPackage; scoped: boolean } | undefined>;
  symbol(pkg: PackageCoordinate, id: SymbolId): Promise<Symbol | undefined>;
  resolve(origin: PackageCoordinate, reference: Reference): Promise<Symbol | undefined>;
  /** Find reference targets, including overloads, using package indexes. */
  resolveSummaries(origin: PackageCoordinate, reference: Reference, options?: Pick<CrawlOptions, "minimumRelease">): Promise<readonly ResolvedSymbolSummary[]>;
  /** Clear all cached reads. */
  refresh(): void;
}

export type DeclarationLookup =
  | { status: "found"; declaration: HostedDeclaration }
  | { status: "missing-package" }
  | { status: "missing-export" }
  | { status: "ambiguous"; matches: readonly ResolvedSymbolSummary[] };

/** Clients created by the browser and server factories. */
export interface HostedGrainClient extends GrainClient {
  /** Explain a missing or ambiguous path and return candidate summaries. */
  lookupDeclaration(pkg: PackageCoordinate, path: readonly string[], options?: DeclarationOptions): Promise<DeclarationLookup>;
  /** Resolve one public export, following re-exports. Missing or ambiguous paths return undefined. */
  openDeclaration(pkg: PackageCoordinate, path: readonly string[], options?: DeclarationOptions): Promise<HostedDeclaration | undefined>;
  /** Subscribe to snapshot changes. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /** Stable across reads. Increases once per refresh. */
  getRevision(): number;
  /** Clear cached reads and notify subscribers, including mounted React readers. */
  refresh(): void;
}

/** JSON-compatible state captured by a Grain server client. */
export interface GrainClientState {
  readonly version: 1;
  readonly artifacts: Readonly<Record<string, unknown>>;
}

export interface GrainClientOptions {
  fetch?: typeof globalThis.fetch;
  /** Seed the client with artifacts from the same dataset. */
  initialState?: GrainClientState;
}

export function createGrainClient(baseUrl: string | URL, options?: GrainClientOptions): HostedGrainClient;

export { bindCatalog } from "./catalog.js";
export type { CatalogClient, GrainCatalog, PackageName, SymbolPath } from "./catalog.js";
