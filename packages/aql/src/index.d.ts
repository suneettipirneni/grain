import type {
  EntryPoint,
  PackageId,
  Release as ReleaseLevel,
  Symbol as ModelSymbol,
  SymbolSummary,
} from "@graindoc/model";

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
type Column<K extends keyof ModelSymbol> = {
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
      : ModelSymbol[K];
type SymbolColumns = { readonly [K in keyof ModelSymbol]-?: Column<K> };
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
export type Symbol = Pick<ModelSymbol, "id" | "name" | "path"> & { parentId?: string };
export type Declaration = ModelSymbol & { symbolId: string };
export type Export = {
  symbolId: string;
  path: string[];
  entryPoint: string;
  conditions: string[];
  release: ReleaseLevel;
};
interface Tables {
  bindings: Symbol;
  declarations: Declaration;
  exports: Export;
}
type TableName = keyof Tables;
type TableField<T extends TableName, K extends keyof Tables[T]> = {
  readonly table: T;
  readonly key: K;
  readonly [column]: "field";
  readonly package?: false;
};
type Fields<T extends TableName> = { readonly [K in keyof Tables[T]]-?: TableField<T, K> };
type Indexed<T extends TableName> = Fields<T>[keyof Tables[T] &
  (keyof SymbolSummary | "parentId" | "symbolId" | "entryPoint" | "conditions")];
type AnyField = { [T in TableName]: Fields<T>[keyof Tables[T]] }[TableName];
type IndexedField = { [T in TableName]: Indexed<T> }[TableName];
type FieldValue<C> = C extends { table: infer T extends TableName; key: infer K }
  ? Tables[T][K & keyof Tables[T]]
  : never;
declare const table: unique symbol;
type Table<T extends TableName> = Fields<T> & { readonly [table]: T };
export const Symbol: Table<"bindings">;
export const Declaration: Table<"declarations">;
export const Export: Table<"exports">;
interface TableQuery<T extends TableName> extends Query<Tables[T] & { package: PackageRow }, Indexed<T>> {
  from(source: PackageQuery | typeof Package): Query<Tables[T] & { package: PackageRow }, Indexed<T>>;
}
type FilterColumn = Column<Scalar> | PackageColumn | IndexedField;
interface Predicate<C> {
  readonly column: C;
  readonly negate: boolean;
}
interface Order<C> {
  readonly column: C;
  readonly direction: 1 | -1;
}
type Input<C> = C extends IndexedField
  ? FieldValue<C> extends string[]
    ? readonly string[]
    : FieldValue<C>
  : C extends PackageColumn<infer K>
    ? PackageRow[K]
    : C extends Column<infer K extends Scalar>
      ? Value<K>
      : never;
export function eq<C extends FilterColumn>(column: C, value: NoInfer<Input<C>>): Predicate<C>;
export function inArray<C extends FilterColumn>(
  column: C & (NonNullable<Input<C>> extends string ? unknown : never),
  values: readonly string[],
): Predicate<C>;
export function ne<C extends FilterColumn>(column: C, value: NoInfer<Input<C>>): Predicate<C>;
export function asc<C extends FilterColumn>(column: C): Order<C>;
export function desc<C extends FilterColumn>(column: C): Order<C>;

declare const result: unique symbol;
export type PlanColumn = { readonly key: string; readonly indexed: boolean; readonly package?: boolean };
export interface SelectionPlan {
  readonly table?: TableName;
  readonly packages?: boolean;
  readonly entity?: boolean;
  readonly scope?: SelectionPlan;
  readonly owner?: { readonly path: string | readonly string[]; readonly options?: MemberOptions };
  readonly projection?: readonly (readonly [string, PlanColumn])[];
  readonly filters: readonly {
    readonly column: PlanColumn;
    readonly value: string | readonly string[] | boolean | number | undefined;
    readonly negate: boolean;
    readonly inArray?: boolean;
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
type JoinColumn = Column<Scalar | "path"> | PackageColumn | IndexedField;
type JoinValue<C> = C extends IndexedField
  ? NonNullable<FieldValue<C>>
  : C extends Column<infer K>
    ? NonNullable<ModelSymbol[K]>
    : string;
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
type KeyFor<C> = C extends PackageColumn
  ? PackageColumn
  : C extends IndexedField
    ? C | PackageColumn
    : Column<Scalar | "path"> | PackageColumn;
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
  membersOf(...args: Parameters<typeof membersOf>): ScopedSymbols;
}
export const packages: PackageQuery & { readonly [K in keyof PackageRow]: PackageColumn<K> };

export type Package = PackageRow;
export interface PackageMetadata {
  entry: string;
  points: EntryPoint[];
  dependencies: Record<string, string>;
  details: { description?: string; license?: string; homepage?: string; repository?: string };
}
type MetadataColumn = {
  readonly [column]: "metadata";
  readonly key: "metadata";
  readonly package: true;
};
export const Package: { readonly [K in keyof PackageRow]: PackageColumn<K> } & {
  readonly [entityKind]: "package";
  readonly metadata: MetadataColumn;
};

declare const entityKind: unique symbol;
type Entity<K extends Kind> = typeof symbols & { readonly [entityKind]: K };
type KindDeclaration<K extends Kind> = ModelSymbol & { kind: K; package: PackageRow };
export type SymbolRow = ModelSymbol & { package: PackageRow };
type SymbolSource = ScopedSymbols | (typeof symbols & { readonly [entityKind]?: never });
interface EntityQuery<Row> extends Query<Row> {
  from(source: PackageQuery | typeof Package | SymbolSource): Query<Row>;
}
export type Namespace = KindDeclaration<Kind.Namespace>;
export const Namespace: Entity<Kind.Namespace>;
export type TypeParameter = KindDeclaration<Kind.TypeParameter>;
export const TypeParameter: Entity<Kind.TypeParameter>;
export type Class = KindDeclaration<Kind.Class>;
export const Class: Entity<Kind.Class>;
export type Interface = KindDeclaration<Kind.Interface>;
export const Interface: Entity<Kind.Interface>;
export type Enum = KindDeclaration<Kind.Enum>;
export const Enum: Entity<Kind.Enum>;
export type EnumMember = KindDeclaration<Kind.EnumMember>;
export const EnumMember: Entity<Kind.EnumMember>;
export type Function = KindDeclaration<Kind.Function>;
export const Function: Entity<Kind.Function>;
export type Method = KindDeclaration<Kind.Method>;
export const Method: Entity<Kind.Method>;
export type Constructor = KindDeclaration<Kind.Constructor>;
export const Constructor: Entity<Kind.Constructor>;
export type CallSignature = KindDeclaration<Kind.CallSignature>;
export const CallSignature: Entity<Kind.CallSignature>;
export type IndexSignature = KindDeclaration<Kind.IndexSignature>;
export const IndexSignature: Entity<Kind.IndexSignature>;
export type Getter = KindDeclaration<Kind.Getter>;
export const Getter: Entity<Kind.Getter>;
export type Setter = KindDeclaration<Kind.Setter>;
export const Setter: Entity<Kind.Setter>;
export type Variable = KindDeclaration<Kind.Variable>;
export const Variable: Entity<Kind.Variable>;
export type TypeAlias = KindDeclaration<Kind.TypeAlias>;
export const TypeAlias: Entity<Kind.TypeAlias>;
export type Property = KindDeclaration<Kind.Property>;
export const Property: Entity<Kind.Property>;
export type AssociatedConstant = KindDeclaration<Kind.AssociatedConstant>;
export const AssociatedConstant: Entity<Kind.AssociatedConstant>;
export type AssociatedType = KindDeclaration<Kind.AssociatedType>;
export const AssociatedType: Entity<Kind.AssociatedType>;
export type Constant = KindDeclaration<Kind.Constant>;
export const Constant: Entity<Kind.Constant>;
export type Field = KindDeclaration<Kind.Field>;
export const Field: Entity<Kind.Field>;
export type Impl = KindDeclaration<Kind.Impl>;
export const Impl: Entity<Kind.Impl>;
export type Macro = KindDeclaration<Kind.Macro>;
export const Macro: Entity<Kind.Macro>;
export type Module = KindDeclaration<Kind.Module>;
export const Module: Entity<Kind.Module>;
export type Parameter = KindDeclaration<Kind.Parameter>;
export const Parameter: Entity<Kind.Parameter>;
export type Static = KindDeclaration<Kind.Static>;
export const Static: Entity<Kind.Static>;
export type Struct = KindDeclaration<Kind.Struct>;
export const Struct: Entity<Kind.Struct>;
export type Trait = KindDeclaration<Kind.Trait>;
export const Trait: Entity<Kind.Trait>;
export type Union = KindDeclaration<Kind.Union>;
export const Union: Entity<Kind.Union>;
export type Variant = KindDeclaration<Kind.Variant>;
export const Variant: Entity<Kind.Variant>;

type Selection = Record<string, Column<keyof ModelSymbol> | PackageColumn | MetadataColumn | AnyField>;
type Output<C, Row extends ModelSymbol> = C extends MetadataColumn
  ? PackageMetadata | undefined
  : C extends AnyField
    ? FieldValue<C>
    : C extends PackageColumn<infer K>
      ? PackageRow[K]
      : C extends Column<infer K>
        ? Row[K]
        : never;
type Selected<S, Row extends ModelSymbol = ModelSymbol> = { [K in keyof S]: Output<S[K], Row> };
interface SelectCollection {
  <T extends TableName>(type: Table<T>): TableQuery<T>;
  (type: typeof Package): typeof packages;
  <K extends Kind>(type: Entity<K>): EntityQuery<KindDeclaration<K>>;
  <Q extends Query<unknown> | Query<unknown, PackageColumn>>(query: Q): Q;
  (source: SymbolSource): EntityQuery<SymbolRow>;
}

interface Select extends SelectCollection {
  (): { from: SelectCollection };
  <S extends Selection>(
    fields: keyof S extends never
      ? never
      : S extends SymbolTable | typeof Package | { readonly [table]: TableName }
        ? never
        : S,
  ): {
    from<T extends TableName>(
      source: (Table<T> | Query<unknown, Indexed<T>>) &
        (S[keyof S] extends Fields<NoInfer<T>>[keyof Tables[NoInfer<T>]] | PackageColumn ? unknown : never),
    ): Query<Selected<S>, Indexed<T>>;
    from<K extends Kind>(
      source: Extract<S[keyof S], AnyField> extends never ? Entity<K> : never,
    ): Query<Selected<S, KindDeclaration<K>>>;
    from<Row extends SymbolRow>(
      source: Extract<S[keyof S], AnyField> extends never ? Query<Row> : never,
    ): Query<Selected<S, Row>>;
    from(
      source: Extract<S[keyof S], AnyField> extends never ? SymbolSource | Query<unknown> : never,
    ): Query<Selected<S>>;
    from(
      source: S[keyof S] extends PackageColumn | MetadataColumn
        ? typeof Package | Query<unknown, PackageColumn>
        : never,
    ): Query<Selected<S>, PackageColumn>;
  };
}
export const select: Select;
