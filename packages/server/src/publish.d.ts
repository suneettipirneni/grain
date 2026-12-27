import type { GrainHandler } from "./index.js";

export interface GrainPublishStore {
  /** Atomically replace model.json. A null base requires an empty store. */
  commitModel(contents: string, base: string | null): Promise<string | undefined>;
}

export function createGrainPublishHandler(options: { store: GrainPublishStore; token: string }): GrainHandler;
