import type { Symbol, SymbolSummary } from "@graindoc/model";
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

type Column<K extends keyof Symbol> = { readonly key: K };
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

interface Predicate {
  readonly column: Column<Scalar>;
  readonly negate: boolean;
}
interface Order {
  readonly column: Column<Scalar>;
  readonly direction: 1 | -1;
}
export function eq<K extends Scalar>(column: Column<K>, value: NoInfer<Value<K>>): Predicate;
export function ne<K extends Scalar>(column: Column<K>, value: NoInfer<Value<K>>): Predicate;
export function asc(column: Column<Scalar>): Order;
export function desc(column: Column<Scalar>): Order;

declare const result: unique symbol;
export interface Query<Row> {
  readonly [result]: Row;
  where(...conditions: Predicate[]): Query<Row>;
  orderBy(order: Order): Query<Row>;
  limit(count: number): Query<Row>;
}
type Selection = Record<string, Column<keyof Symbol>>;
export function select<S extends Selection>(
  fields: keyof S extends never ? never : S,
): {
  from(source: typeof symbols | Members): Query<{ [K in keyof S]: Symbol[S[K]["key"]] }>;
};

export interface Connection {
  attach(source: PackageIndex | FragmentPackage, name?: string): void;
  detach(name?: string): void;
  all<Row>(query: Query<Row>, name?: string): Promise<Row[]>;
  get<Row>(query: Query<Row>, name?: string): Promise<Row | undefined>;
  close(): void;
}
export function connect(): Connection;
