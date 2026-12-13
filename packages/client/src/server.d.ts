import type { GrainClient, GrainClientState, HostedGrainClient } from "./index.js";

export type GrainRequestHandler = (request: Request) => Response | Promise<Response>;

export interface GrainRequestOptions {
  headers?: HeadersInit;
  signal?: AbortSignal;
}

export interface GrainHandlerClientOptions extends GrainRequestOptions {
  /** The URL path where the handler is mounted. Defaults to "/". */
  basePath?: string;
}

export interface GrainHttpClientOptions extends GrainRequestOptions {
  fetch?: typeof globalThis.fetch;
}

export interface GrainServerClient extends GrainClient {
  /** Capture the artifacts loaded so far as JSON-compatible data. */
  dehydrate(): GrainClientState;
}

export function createGrainServerClient(handler: GrainRequestHandler, options?: GrainHandlerClientOptions): GrainServerClient & HostedGrainClient;
export function createGrainServerClient(baseUrl: string | URL, options?: GrainHttpClientOptions): GrainServerClient & HostedGrainClient;
