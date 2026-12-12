export type Ecosystem = "cargo" | "npm" | "pypi" | (string & {});
export type Release = "internal" | "alpha" | "beta" | "public";
export type Severity = "info" | "warning" | "error";
export type Visibility = "private" | "package" | "protected" | "public";
export type SymbolId = string;

export interface PackageId {
  ecosystem: Ecosystem;
  name: string;
  version: string;
}

export interface PackageSelector extends Partial<Pick<PackageId, "ecosystem" | "version">> {
  name: string;
}

export interface EntryPoint {
  path: string;
  conditions?: string[];
}

export interface Reference {
  entry_point?: EntryPoint;
  package?: PackageSelector;
  path?: string[];
  kind?: string;
  overload?: number;
  target?: SymbolId;
  url?: string;
  /** Presentation destination configured by a consumer. */
  link_url?: string;
  absolute?: boolean;
}

export type SymbolLinkRule = {
  package?: PackageSelector;
  language?: string;
  kind?: string;
  url: string;
} & ({ target: SymbolId; path?: string[] } | { target?: SymbolId; path: string[] });

export interface SymbolLinkContext {
  language?: string;
  package?: PackageId;
}

export interface Source {
  file: string;
  start: [line: number, column: number];
  end: [line: number, column: number];
  url?: string;
}

export interface TypeReference {
  spelling: string;
  span?: [start: number, end: number];
  reference: Reference;
}

export interface TypeExpression {
  text: string;
  references?: TypeReference[];
}

export interface GenericParameter {
  name: string;
  kind: string;
  declaration: string;
  binding?: SymbolId;
  bounds?: TypeExpression[];
  default?: TypeExpression;
}

export interface Heritage {
  kind: string;
  type: TypeExpression;
}

export interface Parameter {
  name: string;
  type_text: string;
  type?: TypeExpression;
  optional?: boolean;
  variadic?: boolean;
  default?: DefaultValue;
}

export interface DefaultValue {
  text: string;
  origin: string;
}

export interface Signature {
  text: string;
  excerpt_references?: TypeReference[];
  parameters?: Parameter[];
  type_parameters?: string[];
  generics?: GenericParameter[];
  constraints?: TypeExpression[];
  heritage?: Heritage[];
  result?: string;
  result_type?: TypeExpression;
  declared_type?: TypeExpression;
  references?: Reference[];
}

export interface DocNode {
  kind: string;
  text?: string;
  children?: DocNode[];
  reference?: Reference;
  attributes?: Record<string, unknown>;
}

export interface DocExample {
  language?: string;
  code: string;
}

/** Public code blocks in display order, including standalone fences. */
export function documentationExamples(documentation: Documentation): DocExample[];

export interface Documentation {
  markdown: string;
  summary: string;
  content?: DocNode[];
  modifiers?: string[];
  sections?: Array<{ kind: string; name?: string; markdown: string }>;
  links?: Array<{ label: string; reference: Reference; private?: boolean }>;
  inherit?: Reference;
  /** Original documentation when inheritance supplied the displayed text. */
  authored?: Documentation;
}

export interface InheritedMember {
  target: Reference;
  signature?: Signature;
}

export interface Event {
  name: string;
  target?: Reference;
  parameters?: Parameter[];
}

export interface Symbol {
  id: SymbolId;
  name: string;
  kind: string;
  path: string[];
  parent?: SymbolId;
  visibility: Visibility;
  release: Release;
  hidden?: boolean;
  overload?: number;
  signature: Signature;
  documentation: Documentation;
  deprecation?: { since: string | null; note: string | null };
  source?: Source;
  relations?: Array<{ kind: string; target: Reference }>;
  inherited_members?: InheritedMember[];
  events?: Event[];
  extensions?: Record<string, unknown>;
}

export interface Export {
  entry_point?: EntryPoint;
  path: string[];
  target: Reference;
  type_only?: boolean;
  glob?: boolean;
  /** This route was materialized from a wildcard. */
  generated?: boolean;
  release?: Release;
  documentation?: Documentation;
}

export interface Diagnostic {
  code: string;
  severity: Severity;
  message: string;
  symbol?: SymbolId;
  source?: Source;
}

export interface Package {
  id: PackageId;
  language: string;
  symbols: Symbol[];
  exports: Export[];
  diagnostics?: Diagnostic[];
  extensions?: Record<string, unknown>;
}

export interface ApiModel {
  format_version: 1;
  packages: Package[];
}

export interface FragmentManifest {
  fragment_version: 1;
  format_version: 1;
  packages: Array<{
    id: PackageId;
    meta: string;
    index?: string;
    prefetch?: { chunks: string[]; routes: Record<string, number[]> };
    /** Optional page indexes keyed by JSON-encoded, ASCII-folded public paths. */
    routes?: Record<string, string>;
    /** Root navigation and entry points, without member summaries or diagnostics. */
    overview?: string;
  }>;
}

export type SymbolSummary = Pick<Symbol, "id" | "name" | "kind" | "path" | "parent" | "visibility" | "release" | "hidden" | "overload"> & {
  chunk: number;
};

export interface PackageMeta extends Omit<Package, "symbols"> {
  symbols: SymbolSummary[];
  chunks: string[];
}

export const formatVersion: 1;
export function parseApiModel(input: unknown): ApiModel;
export function parseFragmentManifest(input: unknown): FragmentManifest;
export function isFragmentPath(path: unknown): path is string;
export function parsePackageMeta(input: unknown): PackageMeta;
export function parseSymbolChunk(input: unknown): Symbol[];
export function packageCoordinate(id: PackageId): string;
export function createSymbolLinkResolver(rules?: readonly SymbolLinkRule[], context?: SymbolLinkContext):
  (reference: Reference, symbol?: Pick<Symbol, "id" | "kind">) => string | undefined;
export function safeSymbolLink(value: unknown): string | undefined;

export interface ExcerptToken {
  spelling: string;
  path: string[];
  /** Half-open UTF-8 byte range into the original text. */
  span: [number, number];
}
export interface ExcerptOptions { language?: string }
export function parseExcerpt(text: string, options?: ExcerptOptions): ExcerptToken[];
export function resolveExcerptReferences(
  excerpt: string | TypeExpression | Signature,
  lookup: (token: ExcerptToken) => Iterable<Reference>,
  options?: ExcerptOptions,
): TypeExpression;
