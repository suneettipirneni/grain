import type { GrainHandler } from "./index.js";

export interface GrainPublishStore {
  read(path: string): Promise<{ text: string; etag: string } | undefined>;
  has(path: string): Promise<boolean>;
  /** Create an immutable fragment, or confirm the existing bytes match. */
  putFragment(path: string, contents: string): Promise<boolean>;
  /** Atomically switch manifests if the quoted ETag matches. A null base requires an empty store. */
  commitManifest(contents: string, base: string | null): Promise<string | undefined>;
}

export function createGrainPublishHandler(options: { store: GrainPublishStore; token: string }): GrainHandler;
