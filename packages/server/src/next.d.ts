import type { GrainHandler, GrainServerOptions } from "@graindoc/server";
export function createNextHandlers(options: GrainServerOptions): { GET: GrainHandler; HEAD: GrainHandler };
