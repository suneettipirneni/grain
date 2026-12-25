import type { ApiModel, EntryPoint, PackageId, Symbol as Declaration } from "@graindoc/model";
import type { PackageMetadata, Statement } from "@graindoc/crawler/aql";

type Value = string | number | null;
/** Common subset used by the node:sqlite and browser adapters. */
export interface SQLiteConnection {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...values: Value[]): unknown;
    get(...values: Value[]): unknown;
    all(...values: Value[]): unknown[];
  };
}
type Detail = Pick<
  Declaration,
  | "id"
  | "name"
  | "kind"
  | "path"
  | "parent"
  | "visibility"
  | "release"
  | "overload"
  | "deprecation"
  | "source"
  | "events"
  | "relations"
  | "inherited_members"
> & {
  signature: Pick<
    Declaration["signature"],
    | "text"
    | "result"
    | "type_parameters"
    | "excerpt_references"
    | "result_type"
    | "declared_type"
    | "heritage"
    | "generics"
    | "constraints"
  > & {
    parameters?: Pick<
      NonNullable<Declaration["signature"]["parameters"]>[number],
      "name" | "type_text" | "optional" | "variadic"
    >[];
  };
  documentation: Pick<Declaration["documentation"], "summary" | "markdown" | "content">;
};
export interface ExportRow {
  path: string[];
  entryPoint: string;
  conditions: string[];
  symbolId: string;
  declarations: Detail[];
}
type Branch = "declarations" | "signature" | "parameters" | "documentation" | "source" | "deprecation";
type Item<T> = T extends readonly (infer R)[] ? R : T;
type Fields<T> = { [K in keyof T]?: K extends Branch ? Fields<Item<NonNullable<T[K]>>> : true };
type Exact<T, S> = {
  [K in keyof S]: K extends keyof T
    ? K extends Branch
      ? Exact<Item<NonNullable<T[K]>>, S[K]>
      : true
    : never;
};
type Project<T, S> = S extends true
  ? T
  : T extends readonly (infer I)[]
    ? Project<I, S>[]
    : T extends object
      ? { [K in keyof T as K extends keyof S ? K : never]: Project<T[K], S[K & keyof S]> }
      : T;
export interface StoredPackage {
  id: PackageId;
  language: string;
  entries: { path: string; conditions: string[] }[];
  metadata?: PackageMetadata;
}
export type Selection = Fields<ExportRow>;
export type DeclarationSelection = Fields<Detail>;
declare const row: unique symbol;
export interface Query<Row> {
  readonly selection: true;
  readonly coordinate: string;
  readonly entryPoint: string;
  readonly fields: Selection & { package?: Fields<StoredPackage> };
  readonly [row]: Row;
}
interface Select {
  select<const S extends Selection>(fields: S & Exact<ExportRow, S>): Query<Project<ExportRow, S>>;
}
interface SelectDeclarations<Missing = never> {
  select<const S extends DeclarationSelection>(
    fields: S & Exact<Detail, S>,
  ): Query<Project<Detail, S> | Missing>;
}
export function packageQuery(
  spec: string,
  entry?: string | EntryPoint,
): {
  /** Stored package identities. Omit entry to discover every saved variant. */
  select<const S extends Fields<StoredPackage>>(
    fields: S & Exact<StoredPackage, S>,
  ): Query<Project<StoredPackage, S>>;
  declarations: {
    /** One slot per requested ID, in order. Missing and inaccessible IDs produce null. */
    where(filter: { ids: readonly string[]; parent?: never }): SelectDeclarations<null>;
    /** Immediate owned declarations in model order, independent of public export paths. */
    where(filter: { parent: string | readonly string[]; ids?: never }): SelectDeclarations;
  };
  exports: Select & {
    where(filter: {
      path?: readonly string[];
      parent?: readonly string[];
      symbolId?: string;
      ids?: readonly string[];
    }): Select;
  };
};
export interface Reader {
  package: typeof packageQuery;
  all<Row>(query: Query<Row> | Statement<Row>): Promise<Row[]>;
  get<Row>(query: Query<Row> | Statement<Row>): Promise<Row | undefined>;
  batch<Row>(queries: readonly (Query<Row> | Statement<Row>)[]): Promise<(Row | undefined)[]>;
}
export interface Database extends Reader {
  save(model: ApiModel): Promise<void>;
  pin(name: string, coordinates: readonly string[]): void;
  snapshots(): { name: string; coordinate: string }[];
  snapshot(name: string): Reader;
  unpin(name: string): void;
  remove(spec: string): void;
  close(): void;
}
export function database(connection: SQLiteConnection, options?: { readOnly?: boolean }): Database;
