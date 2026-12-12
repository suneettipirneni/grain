/**
 * A widget implemented by the JavaScript package.
 *
 * @remarks
 * Related Rust entry point is {@link cargo:grain-fixture@1.2.3#make}.
 * Prefer {@link (make:2) | the string overload}.
 * @privateRemarks Internal implementation note. Refer to {@link (make:1) | private overload notes}.
 * @public
 */
export interface Widget<T = string> {
  /** The current value. */
  readonly value: T;
  /** @beta */
  replace(value: T): Widget<T>;
}

/** @public */
export declare function make(value: number): Widget<number>;
/** @public */
export declare function make(value: string): Widget<string>;

/** @public */
export declare function incomplete(): Hidden;

/** @internal */
export interface Internal {
  marker: string;
}

interface Hidden {
  secret: string;
}

/**
 * Describes a value.
 *
 * @remarks One remark.
 * @typeParam T - The value type.
 * @param value - The input.
 * @returns Its text.
 * @example describe(1)
 * @example describe(true)
 * @public
 */
export declare function describe<T>(value: T): string;

/**
 * @deprecated Use make.
 * @public
 */
export declare const old: number;

export {};

/** An input to the linked signature. @public */
export interface Request {
  query: string;
}

/** An output from the linked signature. @public */
export interface Reply {
  data: string;
}

/** @public */
export type Outcome<T extends Request = Request> = Reply | { input: T; tag: "é"; other: Reply };

/** @public */
export declare function transform<T extends Request = Request>(
  value: T | Request,
): ["é", Reply, Promise<Reply>, T];

/** @public */
export interface Detailed extends Reply {
  readonly request: Request;
}


/** @public */
export type InputShape = {
  request: Request;
};
