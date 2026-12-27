import { parseApiModel } from "@graindoc/model";
import { artifactBase } from "./url.mjs";

export async function publishApiChanges(baseUrl, read, { token, fetch: send = globalThis.fetch, signal } = {}) {
  if (!token) throw new TypeError("Grain publishing requires a bearer token");
  const base = artifactBase(new URL(baseUrl));
  const text = await read("model.json");
  parseApiModel(text);
  const previous = await send(new URL("model.json", base), { signal });
  if (!previous.ok && previous.status !== 404) throw new Error("Could not load the remote model");
  const etag = previous.headers.get("ETag");
  if (previous.ok && !etag) throw new Error("The remote Grain model has no ETag");
  if (previous.ok && await previous.text() === text) return { etag, changed: 0 };
  const result = await send(new URL("publish", base), {
    method: "POST", signal, body: text, redirect: "error",
    headers: {
      "Content-Type": "application/json", Authorization: "Bearer " + token,
      ...(previous.ok ? { "If-Match": etag } : { "If-None-Match": "*" }),
    },
  });
  if (!result.ok) throw new Error("Could not publish model (HTTP " + result.status + ")");
  return result.json();
}
