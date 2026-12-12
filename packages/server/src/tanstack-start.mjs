import { createGrainHandler } from "./index.mjs";

export function createTanStackStartHandlers(options) {
  const handle = createGrainHandler(options);
  const serve = ({ request }) => handle(request);
  return { GET: serve, HEAD: serve };
}
