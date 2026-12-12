import { createGrainHandler } from "./index.mjs";

export function createHonoHandler(options) {
  const handle = createGrainHandler(options);
  return context => handle(context.req.raw);
}
