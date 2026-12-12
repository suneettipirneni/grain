import { createGrainHandler } from "./index.mjs";

export function createNextHandlers(options) {
  const handle = createGrainHandler(options);
  return { GET: handle, HEAD: handle };
}
