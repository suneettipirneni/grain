import { createClient } from "./client.mjs";
import { artifactBase } from "./url.mjs";

export function createGrainServerClient(source, { basePath = "/", fetch: fetchArtifact = globalThis.fetch, headers, signal } = {}) {
  const inProcess = typeof source === "function";
  const base = artifactBase(inProcess ? handlerBase(basePath) : new URL(source));
  const requestHeaders = new Headers(headers);
  if (!requestHeaders.has("Accept")) requestHeaders.set("Accept", "application/json");

  return createClient(path => {
    signal?.throwIfAborted();
    const url = new URL(path, base);
    const init = { headers: new Headers(requestHeaders), signal };
    return inProcess ? source(new Request(url, init)) : fetchArtifact(url, init);
  }, { collect: true });
}

function handlerBase(basePath) {
  if (!basePath.startsWith("/") || basePath.startsWith("//") || /[?#\\]/.test(basePath)) {
    throw new TypeError("Grain basePath must be an absolute URL path");
  }
  return new URL(basePath, "https://grain.invalid");
}
