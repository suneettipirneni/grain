import type { GrainServerOptions } from "@graindoc/server";
export function createHonoHandler(options: GrainServerOptions): (context: { req: { raw: Request } }) => Promise<Response>;
