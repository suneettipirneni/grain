/** A request to send. Read the [usage guide](/guides/start.md#usage).
 * @public
 */
export interface Request {
  /** The search query. */
  query: string;
}
/** A reply from the service.
 * @public
 */
export interface Reply { data: string; }
/** A reusable container.
 * @public
 */
export declare class Container<T> {
  /** Returns the current value. */
  get(): T;
}
/** A container with inherited members specialized to strings.
 * @public
 */
export declare class TextContainer extends Container<string> {
  /** Replaces its contents. */
  set(value: string): void;
}
/** Parse a numeric request.
 * @param value - The numeric input.
 * @returns A request.
 * @public
 */
export declare function parse(value: number): Request;
/** Parse text into a request.
 * @public
 */
export declare function parse(value: string): Request;
/** Send a request and preserve its type.
 *
 * See {@link cargo:grain-site-rust@0.1.0#make | the Rust constructor}.
 * @typeParam T - The request type.
 * @param request - The request to send.
 * @returns A reply and the original request.
 * @example
 * ```ts
 * const result = send({ query: "café" });
 * ```
 * @privateRemarks This secret implementation note must never be published.
 * @public
 */
export declare function send<T extends Request = Request>(request: T | Request): ["é", Reply, T];
/**
 * @public
 */
export { Request as RequestAlias };
/** @deprecated Use send instead.
 * @public
 */
export declare function legacy(request: Request): Reply;
/** @internal */
export declare function hidden(): void;
