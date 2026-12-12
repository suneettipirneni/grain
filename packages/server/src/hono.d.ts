import type { GrainServerOptions } from "@graindocs/server";
export function createHonoHandler(options: GrainServerOptions): (context: { req: { raw: Request } }) => Promise<Response>;
