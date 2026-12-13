import type { DeclarationOptions, HostedGrainClient } from "./index.js";

/** Structural type of the module emitted by grain typegen. Only packages exist at runtime. */
export interface GrainCatalog {
  readonly packages: Readonly<Record<string, string>>;
  readonly tuples?: Record<string, readonly string[]>;
  readonly paths?: Record<string, Record<string, DeclarationOptions>>;
}

export type PackageName<C extends GrainCatalog> = keyof C["packages"] & string;
type Exports<C extends GrainCatalog, N extends PackageName<C>> =
  NonNullable<C["paths"]>[C["packages"][N]];
export type SymbolPath<C extends GrainCatalog, N extends PackageName<C>> =
  keyof Exports<C, N> & string;

type Escape<S extends string> = S extends `${infer First}\\${infer Next}`
  ? `${Escape<First>}\\\\${Escape<Next>}`
  : S extends `${infer First}.${infer Next}` ? `${Escape<First>}\\.${Escape<Next>}` : S;
type Join<P> = P extends string ? P
  : P extends readonly [infer Head extends string, ...infer Rest]
    ? Rest extends [] ? Escape<Head> : `${Escape<Head>}.${Join<Rest>}`
    : "";

export type PathInput<C extends GrainCatalog, N extends PackageName<C>> =
  SymbolPath<C, N> | NonNullable<C["tuples"]>[C["packages"][N]];
export type PathOptions<C extends GrainCatalog, N extends PackageName<C>, P> =
  Exports<C, N>[Join<P> & keyof Exports<C, N>];

type Options<T> = {} extends T ? [options?: T] : [options: T];
export type DeclarationReader<C extends GrainCatalog, Result, Extra = unknown, Prefix extends unknown[] = []> =
  <N extends PackageName<C>, const P extends PathInput<C, N>>(
    ...args: [...Prefix, name: N, path: P, ...options: Options<PathOptions<C, N, P> & Extra>]
  ) => Result;

export interface CatalogClient<C extends GrainCatalog, Client extends HostedGrainClient> {
  /** Original client for dynamic selections, refresh and server dehydration. */
  readonly client: Client;
  readonly catalog: C;
  openPackage(name: PackageName<C>): ReturnType<Client["openPackage"]>;
  openOverview(name: PackageName<C>): ReturnType<Client["openOverview"]>;
  openRoute<N extends PackageName<C>>(name: N, path: PathInput<C, N>): ReturnType<Client["openRoute"]>;
  prefetch<N extends PackageName<C>>(name: N, path: PathInput<C, N>): Promise<void>;
  openDeclaration: DeclarationReader<C, ReturnType<Client["openDeclaration"]>>;
  lookupDeclaration: DeclarationReader<C, ReturnType<Client["lookupDeclaration"]>>;
}

/** Bind a generated catalog to a browser or server client without creating a second cache. */
export function bindCatalog<C extends GrainCatalog, Client extends HostedGrainClient>(
  client: Client, catalog: C,
): CatalogClient<C, Client>;
export function catalogPackage<C extends GrainCatalog, N extends PackageName<C>>(catalog: C, name: N): C["packages"][N];
export function catalogPath(path: string | readonly string[]): readonly string[];
