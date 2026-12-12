import type { Contract as Owned } from "@grain/support";
import type { Runtime } from "@peer/runtime";

/** @public */
export interface Config {
  contract: Owned;
  runtime: Runtime;
}

export type { Contract as ExternalContract } from "@grain/support";
export * as Peer from "@peer/runtime";
export * from "./star.js";
export * as Local from "./star.js";
