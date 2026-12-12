/**
 * Package-level text.
 * @packageDocumentation
 * @beta
 */

/**
 * Custom tags can carry a {@glyph warning}.
 * @platform site
 * @platform tool
 * @mystery undefined
 * @param value missing the delimiter
 * @public
 */
export declare function custom(value: string): string;

/** @public @public */
export interface Repeated {}

/** @internal */
export interface NoUnderscore {
  innocent: string;
  /** @public */
  tooWide: string;
}

export interface Missing {}

/** @beta */
export interface Container {
  inherited: number;
}

/** @public */
export declare enum Conflicting { Example = 1 }
/** @alpha */
export declare namespace Conflicting { export const example: 1; }

/** @public */
export declare function mixed(value: number): number;
/** @beta */
export declare function mixed(value: string): string;

/** @public */
export declare function _mixedInternal(value: number): number;
/** @internal */
export declare function _mixedInternal(value: boolean): boolean;

/** @packageDocumentation */
export declare function misplaced(): void;

/**
 * Generated lookup table.
 * @internal @preapproved
 */
export declare enum _Approved {
  Example = 1
}

/** @public @preapproved */
export interface InvalidApproval {}

/** @public */
export declare class Counter {
  /** Number of entries. */
  get count(): number;
  /** Misplaced setter documentation. */
  set count(value: number);
}
