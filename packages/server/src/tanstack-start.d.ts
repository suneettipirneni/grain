import type { GrainServerOptions } from "@graindoc/server";

export type StartArtifactHandler = (context: { request: Request }) => Promise<Response>;

/** Mount under server.handlers on a TanStack Start splat route. */
export function createTanStackStartHandlers(options: GrainServerOptions): {
  GET: StartArtifactHandler;
  HEAD: StartArtifactHandler;
};
