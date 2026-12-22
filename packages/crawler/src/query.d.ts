import type { SQLiteSource } from "@graindoc/crawler/aql/sqlite";
import type { PackageId, Symbol, SymbolSummary } from "@graindoc/model";
import type { PackageIndex, FragmentPackage } from "@graindoc/crawler";

export enum Kind {
  Namespace = "namespace",
  TypeParameter = "type-parameter",
  Class = "class",
  Interface = "interface",
  Enum = "enum",
  EnumMember = "enum-member",
  Function = "function",
  Method = "method",
  Constructor = "constructor",
  CallSignature = "call-signature",
  IndexSignature = "index-signature",
  Getter = "getter",
  Setter = "setter",
  Variable = "variable",
  TypeAlias = "type-alias",
  Property = "property",
  AssociatedConstant = "associated-constant",
  AssociatedType = "associated-type",
  Constant = "constant",
  Field = "field",
  Impl = "impl",
  Macro = "macro",
  Module = "module",
  Parameter = "parameter",
  Static = "static",
  Struct = "struct",
  Trait = "trait",
  Union = "union",
  Variant = "variant",
}

export enum Visibility {
  Private = "private",
  Package = "package",
  Protected = "protected",
  Public = "public",
}

export enum Release {
  Internal = "internal",
  Alpha = "alpha",
  Beta = "beta",
  Public = "public",
}

type Column<K extends keyof Symbol> = { readonly key: K; readonly package?: false };
type Scalar = Exclude<keyof SymbolSummary, "chunk" | "path">;
type Value<K extends Scalar> = K extends "kind"
  ? Kind
  : K extends "visibility"
    ? Visibility
    : K extends "release"
      ? Release
      : Symbol[K];
export const symbols: { readonly [K in keyof Symbol]-?: Column<K> };
interface Members {
  readonly path: string | readonly string[];
}
export function membersOf(...args: Parameters<PackageIndex["resolve"]>): Members;

export interface PackageRow extends PackageId {
  alias: string;
  language: string;
}
type PackageColumn<K extends keyof PackageRow = keyof PackageRow> = {
  readonly key: K;
  readonly package: true;
};
type FilterColumn = Column<Scalar> | PackageColumn;
interface Predicate<C> {
  readonly column: C;
  readonly negate: boolean;
}
interface Order<C> {
  readonly column: C;
  readonly direction: 1 | -1;
}
type Input<C> =
  C extends PackageColumn<infer K>
    ? PackageRow[K]
    : C extends Column<infer K extends Scalar>
      ? Value<K>
      : never;
export function eq<C extends FilterColumn>(column: C, value: NoInfer<Input<C>>): Predicate<C>;
export function ne<C extends FilterColumn>(column: C, value: NoInfer<Input<C>>): Predicate<C>;
export function asc<C extends FilterColumn>(column: C): Order<C>;
export function desc<C extends FilterColumn>(column: C): Order<C>;

declare const result: unique symbol;
interface Statement<Row> {
  readonly [result]: Row;
}
export interface Query<Row, C = Column<Scalar>> extends Statement<Row> {
  where(...conditions: Predicate<C>[]): this;
  orderBy(order: Order<C>): this;
  limit(count: number): this;
}
declare const scoped: unique symbol;
interface ScopedSymbols {
  readonly [scoped]: true;
}
export interface PackageQuery extends Query<PackageRow, PackageColumn> {
  readonly symbols: ScopedSymbols;
  membersOf(...args: Parameters<typeof membersOf>): ScopedSymbols;
}
export const packages: PackageQuery & { readonly [K in keyof PackageRow]: PackageColumn<K> };

type Selection = Record<string, Column<keyof Symbol> | PackageColumn>;
type Output<C> =
  C extends PackageColumn<infer K> ? PackageRow[K] : C extends Column<infer K> ? Symbol[K] : never;
type Selected<S> = { [K in keyof S]: Output<S[K]> };
export function select<S extends Selection>(
  fields: keyof S extends never ? never : S,
): {
  from(source: typeof symbols | Members | ScopedSymbols): Query<Selected<S>>;
  from(source: S[keyof S] extends PackageColumn ? PackageQuery : never): Query<Selected<S>, PackageColumn>;
};

export interface Connection {
  attach(source: PackageIndex | FragmentPackage | SQLiteSource, name?: string): void;
  detach(name?: string): void;
  all<Row>(query: Statement<Row>, name?: string): Promise<Row[]>;
  get<Row>(query: Statement<Row>, name?: string): Promise<Row | undefined>;
  close(): void;
}
export function connect(): Connection;
