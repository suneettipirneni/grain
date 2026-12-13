import { createClient } from "./client.mjs";
import { artifactBase } from "./url.mjs";

export function createGrainClient(baseUrl, { fetch: fetchArtifact = globalThis.fetch, initialState } = {}) {
  const base = artifactBase(new URL(baseUrl, globalThis.location?.href));
  return createClient(
    path => fetchArtifact(new URL(path, base), { headers: { Accept: "application/json" } }),
    { initialState },
  );
}

export { bindCatalog } from "./catalog.mjs";
