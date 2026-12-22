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

export type Package = PackageRow;
export const Package: { readonly [K in keyof PackageRow]: PackageColumn<K> } & {
  readonly [entityKind]: "package";
};

declare const entityKind: unique symbol;
type Entity<K extends Kind> = typeof symbols & { readonly [entityKind]: K };
type Declaration<K extends Kind> = Symbol & { kind: K; package: PackageRow };
interface EntityQuery<K extends Kind> extends Query<Declaration<K>> {
  from(source: PackageQuery | ScopedSymbols | typeof symbols | Members): this;
}
export type Namespace = Declaration<Kind.Namespace>;
export const Namespace: Entity<Kind.Namespace>;
export type TypeParameter = Declaration<Kind.TypeParameter>;
export const TypeParameter: Entity<Kind.TypeParameter>;
export type Class = Declaration<Kind.Class>;
export const Class: Entity<Kind.Class>;
export type Interface = Declaration<Kind.Interface>;
export const Interface: Entity<Kind.Interface>;
export type Enum = Declaration<Kind.Enum>;
export const Enum: Entity<Kind.Enum>;
export type EnumMember = Declaration<Kind.EnumMember>;
export const EnumMember: Entity<Kind.EnumMember>;
export type Function = Declaration<Kind.Function>;
export const Function: Entity<Kind.Function>;
export type Method = Declaration<Kind.Method>;
export const Method: Entity<Kind.Method>;
export type Constructor = Declaration<Kind.Constructor>;
export const Constructor: Entity<Kind.Constructor>;
export type CallSignature = Declaration<Kind.CallSignature>;
export const CallSignature: Entity<Kind.CallSignature>;
export type IndexSignature = Declaration<Kind.IndexSignature>;
export const IndexSignature: Entity<Kind.IndexSignature>;
export type Getter = Declaration<Kind.Getter>;
export const Getter: Entity<Kind.Getter>;
export type Setter = Declaration<Kind.Setter>;
export const Setter: Entity<Kind.Setter>;
export type Variable = Declaration<Kind.Variable>;
export const Variable: Entity<Kind.Variable>;
export type TypeAlias = Declaration<Kind.TypeAlias>;
export const TypeAlias: Entity<Kind.TypeAlias>;
export type Property = Declaration<Kind.Property>;
export const Property: Entity<Kind.Property>;
export type AssociatedConstant = Declaration<Kind.AssociatedConstant>;
export const AssociatedConstant: Entity<Kind.AssociatedConstant>;
export type AssociatedType = Declaration<Kind.AssociatedType>;
export const AssociatedType: Entity<Kind.AssociatedType>;
export type Constant = Declaration<Kind.Constant>;
export const Constant: Entity<Kind.Constant>;
export type Field = Declaration<Kind.Field>;
export const Field: Entity<Kind.Field>;
export type Impl = Declaration<Kind.Impl>;
export const Impl: Entity<Kind.Impl>;
export type Macro = Declaration<Kind.Macro>;
export const Macro: Entity<Kind.Macro>;
export type Module = Declaration<Kind.Module>;
export const Module: Entity<Kind.Module>;
export type Parameter = Declaration<Kind.Parameter>;
export const Parameter: Entity<Kind.Parameter>;
export type Static = Declaration<Kind.Static>;
export const Static: Entity<Kind.Static>;
export type Struct = Declaration<Kind.Struct>;
export const Struct: Entity<Kind.Struct>;
export type Trait = Declaration<Kind.Trait>;
export const Trait: Entity<Kind.Trait>;
export type Union = Declaration<Kind.Union>;
export const Union: Entity<Kind.Union>;
export type Variant = Declaration<Kind.Variant>;
export const Variant: Entity<Kind.Variant>;

type Selection = Record<string, Column<keyof Symbol> | PackageColumn>;
type Output<C> =
  C extends PackageColumn<infer K> ? PackageRow[K] : C extends Column<infer K> ? Symbol[K] : never;
type Selected<S> = { [K in keyof S]: Output<S[K]> };
export function select(type: typeof Package): typeof packages;
export function select<K extends Kind>(type: Entity<K>): EntityQuery<K>;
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
