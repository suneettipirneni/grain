import type { DeclarationReader, GrainCatalog, PackageName, PathInput } from "@graindocs/client/catalog";
import type { Crawler, CrawlOptions, ExportEntry } from "@graindocs/crawler";
import type { Documentation, Package, PackageId, Signature, Symbol, SymbolId, TypeExpression } from "@graindocs/model";
import type * as Views from "./views.js";

export type HrefFor<LinkedSymbol = Symbol> = Views.HrefFor<LinkedSymbol>;
export type ApiLink<LinkedSymbol = Symbol> = Views.ApiLink<LinkedSymbol>;
export type ApiTypeLink<LinkedSymbol = Symbol> = Views.ApiTypeLink<LinkedSymbol>;
export type ApiTypeView<LinkedSymbol = Symbol> = Views.ApiTypeView<LinkedSymbol>;
export type ApiParameterView<LinkedSymbol = Symbol> = Views.ApiParameterView<LinkedSymbol>;
export type ApiSignatureView<LinkedSymbol = Symbol> = Views.ApiSignatureView<LinkedSymbol>;
export type ApiDocNode<LinkedSymbol = Symbol> = Views.ApiDocNode<LinkedSymbol>;
export type ApiDocumentationView<LinkedSymbol = Symbol> = Views.ApiDocumentationView<LinkedSymbol>;
export type ApiSymbolView<LinkedSymbol = Symbol, ExportRoute = ExportEntry> = Views.ApiSymbolView<LinkedSymbol, ExportRoute>;
export type ApiNavigation = Views.ApiNavigation<Package, ExportEntry>;

export function useGrain(model: unknown): Crawler;
export function useApiNavigation(
  crawler: Crawler,
  id: string | PackageId,
  options?: CrawlOptions & { path?: readonly string[] },
): ApiNavigation;
export interface ApiDeclarationOptions extends CrawlOptions {
  kind?: string;
  overload?: number;
  hrefFor?: HrefFor;
}
export type ApiLookup =
  | { status: "found"; view: ApiSymbolView }
  | { status: "ambiguous"; matches: readonly (ExportEntry & { symbol: Symbol })[] }
  | { status: "missing-package" }
  | { status: "missing-export" };
/** Return the selected view or the matching local exports when a path is ambiguous. */
export function useApiLookup(
  crawler: Crawler,
  id: string | PackageId,
  path: readonly string[],
  options?: ApiDeclarationOptions,
): ApiLookup;
/** Resolve a unique public declaration in an in-memory model, without fetching. */
export function useApiDeclaration(
  crawler: Crawler,
  id: string | PackageId,
  path: readonly string[],
  options?: ApiDeclarationOptions,
): ApiSymbolView | undefined;
export function useApiSymbol(crawler: Crawler, id?: SymbolId, hrefFor?: HrefFor): ApiSymbolView | undefined;
export function useApiSignature(crawler: Crawler, signature: Signature, hrefFor?: HrefFor): ApiSignatureView;
export function useApiSignature(crawler: Crawler, signature?: Signature, hrefFor?: HrefFor): ApiSignatureView | undefined;
export function useApiType(crawler: Crawler, expression: TypeExpression, hrefFor?: HrefFor): ApiTypeView;
export function useApiType(crawler: Crawler, expression?: TypeExpression, hrefFor?: HrefFor): ApiTypeView | undefined;
export function useApiDocumentation(crawler: Crawler, documentation: Documentation, hrefFor?: HrefFor): ApiDocumentationView;
export function useApiDocumentation(crawler: Crawler, documentation?: Documentation, hrefFor?: HrefFor): ApiDocumentationView | undefined;

export interface CatalogHooks<C extends GrainCatalog> {
  useApiNavigation<N extends PackageName<C>>(
    crawler: Crawler, name: N, options?: CrawlOptions & { path?: PathInput<C, N> },
  ): ApiNavigation;
  useApiDeclaration: DeclarationReader<C, ApiSymbolView | undefined, { hrefFor?: HrefFor }, [crawler: Crawler]>;
  useApiLookup: DeclarationReader<C, ApiLookup, { hrefFor?: HrefFor }, [crawler: Crawler]>;
}

/** Create synchronous hooks for a generated catalog and a local model. */
export function createApiHooks<C extends GrainCatalog>(catalog: C): CatalogHooks<C>;
