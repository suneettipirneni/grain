import type { GrainHandler, GrainServerOptions } from "@graindocs/server";
export function createNextHandlers(options: GrainServerOptions): { GET: GrainHandler; HEAD: GrainHandler };
