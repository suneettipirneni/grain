import type { EntryPoint, PackageSelector, Reference as ModelReference } from "./index.js";

/** An immutable authored selector. Parsing never resolves a package or opens a URL. */
export class Reference {
  /** Append relative syntax to a base. Throws TypeError for invalid syntax. */
  constructor(input: string, base?: string | Reference);
  static parse(input: unknown, base?: string | Reference): Reference | null;
  static canParse(input: unknown, base?: string | Reference): boolean;
  readonly package: Readonly<PackageSelector> | undefined;
  readonly path: readonly string[];
  readonly absolute: boolean;
  readonly kind: string | undefined;
  readonly overload: number | undefined;
  /** The containing path, or null at the package or local root. */
  get parent(): Reference | null;
  /** Append exactly one literal name. No decoding or interpretation as syntax. */
  child(name: string): Reference;
  toString(): string;
  toJSON(): string;
  /** Copy to portable data. Entry selection is separate from authored syntax. */
  toReference(entryPoint?: EntryPoint): ModelReference;
}
