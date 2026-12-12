import type { GrainHandler, GrainServerOptions } from "@grain/server";
export function createNextHandlers(options: GrainServerOptions): { GET: GrainHandler; HEAD: GrainHandler };
