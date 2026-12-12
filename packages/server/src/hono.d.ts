import type { GrainServerOptions } from "@grain/server";
export function createHonoHandler(options: GrainServerOptions): (context: { req: { raw: Request } }) => Promise<Response>;
