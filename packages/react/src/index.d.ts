import type { CatalogClient, DeclarationReader, GrainCatalog, PackageName, PathInput, PathOptions } from "@graindocs/client/catalog";
import type { DeclarationLookup, DeclarationOptions, GrainClient, GrainClientOptions, HostedGrainClient, HostedPackage, PackageCoordinate, ResolvedSymbolSummary } from "@graindocs/client";
import type { CrawlOptions } from "@graindocs/crawler";
import type { PackageId, Reference, Symbol, SymbolId } from "@graindocs/model";
import type { ApiNavigation, ApiSymbolView, HrefFor } from "./views.js";
import type { ReactElement, ReactNode } from "react";

export { createGrainClient } from "@graindocs/client";
export type {
  DeclarationLookup, DeclarationOptions, GrainClient, GrainClientOptions, GrainClientState,
  HostedDeclaration, HostedGrainClient, HostedPackage,
  HostedSymbolSummary, PackageCoordinate, ResolvedSymbolSummary,
} from "@graindocs/client";
export type { PackageId, Reference, SymbolId } from "@graindocs/model";
export type {
  ApiDocNode, ApiDocumentationView, ApiLink, ApiNavigation, ApiParameterView,
  ApiSignatureView, ApiSymbolView, ApiTypeLink, ApiTypeView, HrefFor,
} from "./views.js";

export type GrainProviderProps = (
  | { client: GrainClient; baseUrl?: never; fetch?: never; initialState?: never }
  | ({ baseUrl: string | URL; client?: never } & GrainClientOptions)
) & {
  children?: ReactNode;
  /** Suspense placeholder. A URL-based provider always installs a boundary. */
  fallback?: ReactNode;
  /** Optional client-side error boundary. Retry clears the client snapshot and renders again. */
  errorFallback?: (failure: { error: unknown; retry: () => void }) => ReactNode;
};

/** Share a client or create one above the reader's Suspense boundary. */
export function GrainProvider(props: GrainProviderProps): ReactElement;
/** Read the nearest GrainProvider's client. Throws if there is no provider. */
export function useGrainClient(): GrainClient;

export interface ApiNavigationOptions extends CrawlOptions {
  path?: readonly string[];
}

export interface ApiDeclarationOptions extends DeclarationOptions {
  hrefFor?: HrefFor;
}

/** Suspend until the package list is available. */
export function useApiPackages(client?: GrainClient): readonly PackageId[];
/** Open the complete package index without loading declaration bodies. */
export function useApiPackage(id: PackageCoordinate): HostedPackage | undefined;
export function useApiPackage(client: GrainClient, id: PackageCoordinate): HostedPackage | undefined;
/** Scoped navigation is limited to this declaration family and its reference targets. */
export function useApiRoute(id: PackageCoordinate, path: readonly string[]): Awaited<ReturnType<GrainClient["openRoute"]>>;
export function useApiRoute(client: GrainClient, id: PackageCoordinate, path: readonly string[]): Awaited<ReturnType<GrainClient["openRoute"]>>;
/** Load the root sidebar, using the compact overview when available. */
export function useApiOverview(id: PackageCoordinate): Awaited<ReturnType<GrainClient["openOverview"]>>;
export function useApiOverview(client: GrainClient, id: PackageCoordinate): Awaited<ReturnType<GrainClient["openOverview"]>>;
/** Read children, entry points and all matching overloads. */
export function useApiNavigation(id: PackageCoordinate, options?: ApiNavigationOptions): ApiNavigation;
export function useApiNavigation(client: GrainClient, id: PackageCoordinate, options?: ApiNavigationOptions): ApiNavigation;
export type ApiLookup =
  | { status: "found"; view: ApiSymbolView }
  | Exclude<DeclarationLookup, { status: "found" }>;
/** Suspend for a declaration or return the reason it could not be selected. */
export function useApiLookup(id: PackageCoordinate, path: readonly string[], options?: ApiDeclarationOptions): ApiLookup;
export function useApiLookup(client: GrainClient, id: PackageCoordinate, path: readonly string[], options?: ApiDeclarationOptions): ApiLookup;
/** Suspend for one public path. Missing or ambiguous declarations return undefined. */
export function useApiDeclaration(id: PackageCoordinate, path: readonly string[], options?: ApiDeclarationOptions): ApiSymbolView | undefined;
export function useApiDeclaration(client: GrainClient, id: PackageCoordinate, path: readonly string[], options?: ApiDeclarationOptions): ApiSymbolView | undefined;
/** Read a symbol by ID. An absent ID skips the request. */
export function useApiSymbol(pkgId: PackageCoordinate, id?: SymbolId, hrefFor?: HrefFor): ApiSymbolView | undefined;
export function useApiSymbol(client: GrainClient, pkgId: PackageCoordinate, id?: SymbolId, hrefFor?: HrefFor): ApiSymbolView | undefined;
/** Follow a reference to one unambiguous symbol, including across packages. */
export function useApiReference(origin: PackageCoordinate, reference?: Reference): Symbol | undefined;
export function useApiReference(client: GrainClient, origin: PackageCoordinate, reference?: Reference): Symbol | undefined;
/** Resolve candidate owners and overloads without downloading declaration chunks. */
export function useApiReferenceSummaries(origin: PackageCoordinate, reference: Reference, options?: Pick<CrawlOptions, "minimumRelease">): readonly ResolvedSymbolSummary[];
export function useApiReferenceSummaries(client: GrainClient, origin: PackageCoordinate, reference: Reference, options?: Pick<CrawlOptions, "minimumRelease">): readonly ResolvedSymbolSummary[];

declare const apiSymbolReference: unique symbol;
declare const preloadedApiQuery: unique symbol;
export interface ApiSymbolReference {
  readonly [apiSymbolReference]: true;
}
export interface ApiQueryData {
  navigation: ApiNavigation;
  symbol?: ApiSymbolReference;
}
export interface ApiRenderer<T> {
  preload(): void;
  load(): Promise<T>;
}
export function createApiRenderer<T>(initialize: () => T | PromiseLike<T>): ApiRenderer<T>;
export interface PreloadedApiQuery<T = undefined> {
  readonly [preloadedApiQuery]: T;
}
export interface ApiView<T> {
  select(symbol: ApiSymbolView): T;
}
export type ApiQueryOptions = ApiNavigationOptions & { package: PackageCoordinate } & (
  | { symbol?: SymbolId; declaration?: never }
  | {
      path: readonly string[];
      /** Resolve this public path and stream its declaration using the route index. */
      declaration: true | Pick<DeclarationOptions, "kind" | "overload">;
      symbol?: never;
    }
);
type QuerySelection<Selection> = Selection extends DeclarationOptions
  ? Pick<Selection, "entryPoint"> & { declaration: true | Pick<Selection, "kind" | "overload"> }
  : never;
/** Preload a typed declaration by package name and public export path. */
export function loadApiQuery<
  C extends GrainCatalog, N extends PackageName<C>, const P extends PathInput<C, N>, T = undefined,
>(
  client: CatalogClient<C, HostedGrainClient>,
  options: { package: N; path: P; renderer?: ApiRenderer<T> } & QuerySelection<PathOptions<C, N, P>>,
): PreloadedApiQuery<T>;
export function loadApiQuery<T>(
  client: GrainClient,
  options: ApiQueryOptions & { renderer: ApiRenderer<T> },
): PreloadedApiQuery<T>;
export function loadApiQuery(client: GrainClient, options: ApiQueryOptions): PreloadedApiQuery;
export function usePreloadedApiQuery(query: PreloadedApiQuery<unknown>): ApiQueryData;
export function defineApiView<T>(select: (symbol: ApiSymbolView) => T): ApiView<T>;
export function useApiView<T>(view: ApiView<T>, reference?: ApiSymbolReference, hrefFor?: HrefFor): T | undefined;

export { bindCatalog } from "@graindocs/client";
export type { CatalogClient, GrainCatalog, PackageName, SymbolPath } from "@graindocs/client";

export interface CatalogHooks<C extends GrainCatalog> {
  useApiPackage(name: PackageName<C>): HostedPackage | undefined;
  useApiOverview(name: PackageName<C>): Awaited<ReturnType<GrainClient["openOverview"]>>;
  useApiRoute<N extends PackageName<C>>(name: N, path: PathInput<C, N>): Awaited<ReturnType<GrainClient["openRoute"]>>;
  useApiNavigation<N extends PackageName<C>>(name: N, options?: CrawlOptions & { path?: PathInput<C, N> }): ApiNavigation;
  useApiDeclaration: DeclarationReader<C, ApiSymbolView | undefined, { hrefFor?: HrefFor }>;
  useApiLookup: DeclarationReader<C, ApiLookup, { hrefFor?: HrefFor }>;
}

/** Create provider-backed hooks with completions from a generated catalog. Call outside render. */
export function createApiHooks<C extends GrainCatalog>(catalog: C, client?: GrainClient): CatalogHooks<C>;
