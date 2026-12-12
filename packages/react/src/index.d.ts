import type { GrainClient, PackageCoordinate } from "@graindocs/client";
import type { CrawlOptions } from "@graindocs/crawler";
import type { PackageId, Reference, Symbol, SymbolId } from "@graindocs/model";
import type { ApiNavigation, ApiSymbolView, HrefFor } from "./views.js";
import type { ReactElement, ReactNode } from "react";

export { createGrainClient } from "@graindocs/client";
export type { GrainClient } from "@graindocs/client";
export type {
  ApiDocNode, ApiDocumentationView, ApiLink, ApiNavigation, ApiParameterView,
  ApiSignatureView, ApiSymbolView, ApiTypeLink, ApiTypeView, HrefFor,
} from "./views.js";

/** Share an existing client and its cached reads with descendant components. */
export function GrainProvider(props: { client: GrainClient; children?: ReactNode }): ReactElement;
/** Read the nearest GrainProvider's client. Throws if there is no provider. */
export function useGrainClient(): GrainClient;

export function useApiPackages(client: GrainClient): readonly PackageId[];
/** Scoped navigation is limited to this declaration family and its reference targets. */
export function useApiRoute(client: GrainClient, id: PackageCoordinate, path: readonly string[]):
  Awaited<ReturnType<GrainClient["openRoute"]>>;
export function useApiOverview(client: GrainClient, id: PackageCoordinate):
  Awaited<ReturnType<GrainClient["openOverview"]>>;
export function useApiNavigation(
  client: GrainClient,
  id: PackageCoordinate,
  options?: CrawlOptions & { path?: readonly string[] },
): ApiNavigation;
export function useApiSymbol(
  client: GrainClient,
  pkgId: PackageCoordinate,
  id?: SymbolId,
  hrefFor?: HrefFor,
): ApiSymbolView | undefined;
export function useApiReference(client: GrainClient, origin: PackageCoordinate, reference?: Reference): Symbol | undefined;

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
type ApiQueryOptions = CrawlOptions & { package: PackageCoordinate; path?: readonly string[]; symbol?: SymbolId };
export function loadApiQuery<T>(
  client: GrainClient,
  options: ApiQueryOptions & { renderer: ApiRenderer<T> },
): PreloadedApiQuery<T>;
export function loadApiQuery(client: GrainClient, options: ApiQueryOptions): PreloadedApiQuery;
export function usePreloadedApiQuery(query: PreloadedApiQuery<unknown>): ApiQueryData;
export function defineApiView<T>(select: (symbol: ApiSymbolView) => T): ApiView<T>;
export function useApiView<T>(view: ApiView<T>, reference?: ApiSymbolReference, hrefFor?: HrefFor): T | undefined;
