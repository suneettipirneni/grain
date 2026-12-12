import { isFragmentPath } from "@graindocs/model";

const immutable = "public, max-age=31536000, immutable";
const revalidate = "public, max-age=0, must-revalidate";

export function createGrainHandler({ source, basePath = "/", allowOrigin } = {}) {
  if (typeof source !== "function") throw new TypeError("Grain requires an artifact source");
  const base = basePath.endsWith("/") ? basePath : basePath + "/";
  if (!base.startsWith("/") || base.startsWith("//") || /[?#\\]/.test(base)) {
    throw new TypeError("Grain basePath must be an absolute URL path");
  }

  return async request => {
    const pathname = new URL(request.url).pathname;
    const key = pathname.startsWith(base) ? pathname.slice(base.length) : "";
    const fragment = isFragmentPath(key);
    if (!fragment && key !== "manifest.json" && key !== "model.json") {
      return failure(request, 404, "Not found", allowOrigin);
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return failure(request, 405, "Method not allowed", allowOrigin, { Allow: "GET, HEAD" });
    }

    let artifact;
    let bodyOpened = false;
    try {
      artifact = await source(key);
      if (!artifact) return failure(request, 404, "Not found", allowOrigin);
      const headers = jsonHeaders(allowOrigin);
      headers.set("Cache-Control", fragment ? immutable : revalidate);
      const etag = fragment ? `"${key.slice(key.indexOf("/") + 1, -5)}"` : artifact.etag;
      if (etag) headers.set("ETag", etag);
      if (matches(request.headers.get("If-None-Match"), etag)) return new Response(null, { status: 304, headers });
      if (artifact.size !== undefined) headers.set("Content-Length", String(artifact.size));
      if (request.method === "HEAD") return new Response(null, { headers });

      const response = new Response(await artifact.body(), { headers });
      bodyOpened = true;
      return response;
    } catch {
      return failure(request, 500, "Could not read Grain artifact", allowOrigin);
    } finally {
      if (!bodyOpened) await artifact?.close?.();
    }
  };
}

function matches(value, etag) {
  if (!value) return false;
  if (value.trim() === "*") return true;
  if (!etag) return false;
  const opaque = etag.replace(/^W\//, "");
  return value.match(/(?:W\/)?"[^"]*"/g)?.some(tag => tag.replace(/^W\//, "") === opaque);
}

function jsonHeaders(allowOrigin) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  });
  if (allowOrigin) {
    headers.set("Access-Control-Allow-Origin", allowOrigin);
    headers.set("Access-Control-Expose-Headers", "ETag");
  }
  return headers;
}

function failure(request, status, message, allowOrigin, extra) {
  const headers = jsonHeaders(allowOrigin);
  headers.set("Cache-Control", "no-store");
  for (const [name, value] of Object.entries(extra ?? {})) headers.set(name, value);
  const body = request.method === "HEAD" ? null : JSON.stringify({ error: message });
  return new Response(body, { status, headers });
}
