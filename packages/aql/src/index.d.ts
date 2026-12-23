import type { EntryPoint, PackageId, Release as ReleaseLevel, Symbol, SymbolSummary } from "@graindoc/model";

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

// Use the model as the source of truth for field names and optionality.
// Only descriptors from the schema can be used as columns.
declare const column: unique symbol;
type Column<K extends keyof Symbol> = {
  readonly key: K;
  readonly [column]: "symbol";
  readonly package?: false;
};
type Scalar = Exclude<keyof SymbolSummary, "chunk" | "path">;
type Value<K extends Scalar> = K extends "kind"
  ? Kind
  : K extends "visibility"
    ? Visibility
    : K extends "release"
      ? Release
      : Symbol[K];
type SymbolColumns = { readonly [K in keyof Symbol]-?: Column<K> };
declare class SymbolTable {
  private readonly table: true;
}
export const symbols: SymbolColumns & SymbolTable;
export interface MemberOptions {
  minimumRelease?: ReleaseLevel;
  entryPoint?: EntryPoint;
  kind?: string;
  overload?: number;
}
export interface DeclarationOptions extends MemberOptions {
  /** Prefer this ID among exports matching the path. */
  id?: string;
}
export function declarationAt(path: string | readonly string[], options?: DeclarationOptions): ScopedSymbols;
export function membersOf(path: string | readonly string[], options?: MemberOptions): ScopedSymbols;

export interface PackageRow extends PackageId {
  alias: string;
  language: string;
}
type PackageColumn<K extends keyof PackageRow = keyof PackageRow> = {
  readonly key: K;
  readonly [column]: "package";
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
export type PlanColumn = { readonly key: string; readonly indexed: boolean; readonly package?: boolean };
export interface SelectionPlan {
  readonly packages?: boolean;
  readonly entity?: boolean;
  readonly scope?: SelectionPlan;
  readonly owner?: { readonly path: string | readonly string[]; readonly options?: DeclarationOptions; readonly self?: boolean };
  readonly projection?: readonly (readonly [string, PlanColumn])[];
  readonly filters: readonly {
    readonly column: PlanColumn;
    readonly value: string | boolean | number | undefined;
    readonly negate: boolean;
  }[];
  readonly order?: Order<PlanColumn>;
  readonly count?: number;
  readonly joinKeys?: readonly PlanColumn[];
}
export interface JoinPlan {
  readonly join: true;
  readonly left: SelectionPlan;
  readonly right: SelectionPlan;
  readonly outer: boolean;
  readonly count?: number;
}
export type Plan = SelectionPlan | JoinPlan;
export type RowOf<Q> = Q extends Statement<infer Row> ? Row : never;
export interface Statement<Row> {
  readonly plan: Plan;
  readonly [result]: Row;
}
type JoinColumn = Column<Scalar | "path"> | PackageColumn;
type JoinValue<C> = C extends Column<infer K> ? NonNullable<Symbol[K]> : string;
type Compatible<C> = JoinValue<C> extends string ? string : JoinValue<C>;
declare const joinKey: unique symbol;
interface JoinKey<L, R> {
  readonly [joinKey]: [L, R];
}
export function on<L extends JoinColumn>(left: L): JoinKey<L, L>;
export function on<L extends JoinColumn, R extends JoinColumn>(
  left: L,
  right: R & (Compatible<R> extends Compatible<L> ? unknown : never),
): JoinKey<L, R>;
type KeyFor<C> = C extends PackageColumn ? PackageColumn : JoinColumn;
type Keys<C, D> = [JoinKey<KeyFor<C>, KeyFor<D>>, ...JoinKey<KeyFor<C>, KeyFor<D>>[]];
export interface Joined<Left, Right> extends Statement<{ left: Left; right: Right }> {
  readonly plan: JoinPlan;
  limit(count: number): this;
}
export interface Query<Row, C = Column<Scalar>> extends Statement<Row> {
  readonly plan: SelectionPlan;
  innerJoin<R, D>(right: Query<R, D>, ...keys: Keys<C, D>): Joined<Row, R>;
  leftJoin<R, D>(right: Query<R, D>, ...keys: Keys<C, D>): Joined<Row, R | null>;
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
  declarationAt(...args: Parameters<typeof declarationAt>): ScopedSymbols;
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
export type SymbolRow = Symbol & { package: PackageRow };
type SymbolSource = ScopedSymbols | (typeof symbols & { readonly [entityKind]?: never });
interface EntityQuery<Row> extends Query<Row> {
  from(source: PackageQuery | typeof Package | SymbolSource): Query<Row>;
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
type Output<C, Row extends Symbol> =
  C extends PackageColumn<infer K> ? PackageRow[K] : C extends Column<infer K> ? Row[K] : never;
type Selected<S, Row extends Symbol = Symbol> = { [K in keyof S]: Output<S[K], Row> };
interface SelectCollection {
  (type: typeof Package): typeof packages;
  <K extends Kind>(type: Entity<K>): EntityQuery<Declaration<K>>;
  <Q extends Query<unknown> | Query<unknown, PackageColumn>>(query: Q): Q;
  (source: SymbolSource): EntityQuery<SymbolRow>;
}

interface Select extends SelectCollection {
  (): { from: SelectCollection };
  <S extends Selection>(
    fields: keyof S extends never ? never : S extends SymbolTable | typeof Package ? never : S,
  ): {
    from<K extends Kind>(source: Entity<K>): Query<Selected<S, Declaration<K>>>;
    from<Row extends SymbolRow>(source: Query<Row>): Query<Selected<S, Row>>;
    from(source: SymbolSource | Query<unknown>): Query<Selected<S>>;
    from(
      source: S[keyof S] extends PackageColumn ? typeof Package | Query<unknown, PackageColumn> : never,
    ): Query<Selected<S>, PackageColumn>;
  };
}
export const select: Select;
