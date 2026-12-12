import { isFragmentPath } from "@graindocs/model";

const maximumSize = 4 * 1024 * 1024;

export function cacheFragments(basePath, namespace) {
  const base = basePath.endsWith("/") ? basePath : basePath + "/";
  const cachePrefix = "/.grain-cache/v1/" + encodeURIComponent(JSON.stringify(namespace));

  return async (request, context, serve) => {
    const cache = globalThis.caches?.default;
    if (!cache || !context?.waitUntil || request.method !== "GET") return serve();
    const url = new URL(request.url);
    if (!url.pathname.startsWith(base) || !isFragmentPath(url.pathname.slice(base.length))) return serve();

    url.pathname = cachePrefix + url.pathname;
    const key = new Request(url.origin + url.pathname);
    const validator = request.headers.get("If-None-Match");
    const lookup = validator === null ? key : new Request(key, { headers: { "If-None-Match": validator } });
    const hit = await cache.match(lookup).catch(() => undefined);
    if (hit) return hit;

    const response = await serve();
    const size = response.headers.get("Content-Length");
    if (response.status === 200 && size !== null && Number(size) <= maximumSize) {
      context.waitUntil(cache.put(key, response.clone()).catch(() => {}));
    }
    return response;
  };
}
