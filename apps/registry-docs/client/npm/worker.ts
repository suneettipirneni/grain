import { createNpmWorker } from "@graindoc/npm/browser";

const worker = createNpmWorker(() => new Worker(new URL("./extract.worker.ts", import.meta.url), {
  type: "module",
  name: "Graindoc npm",
}));
export const store = worker.store({ name: "grain-registry" });
