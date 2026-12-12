import { createGrainHandler } from "./index.mjs";
import { createGrainPublishHandler } from "./publish.mjs";
import { cacheFragments } from "./cloudflare-cache.mjs";

export function createCloudflareWorker({
  binding = "GRAIN_DOCS", prefix = "", basePath = "/", allowOrigin, publishTokenBinding, cacheImmutable = false,
} = {}) {
  const directory = prefix.replace(/^\/+|\/+$/g, "");
  const path = key => directory ? `${directory}/${key}` : key;
  const publishPath = basePath.replace(/\/$/, "") + "/publish";
  const cached = cacheImmutable && cacheFragments(basePath, [binding, directory, allowOrigin ?? null, Boolean(publishTokenBinding)]);
  return {
    async fetch(request, env, context) {
      const bucket = env[binding];
      if (typeof bucket?.get !== "function") {
        throw new TypeError(`Expected a Cloudflare R2 binding named ${binding}`);
      }
      if (publishTokenBinding && new URL(request.url).pathname === publishPath) {
        const token = env[publishTokenBinding];
        if (typeof token !== "string" || !token) throw new TypeError(`Expected Worker secret ${publishTokenBinding}`);
        return createGrainPublishHandler({ store: publicationStore(bucket, path), token })(request);
      }
      const handler = createGrainHandler({
        basePath, allowOrigin,
        async source(key) {
          const object = await bucket.get(path(key));
          if (!object) return undefined;
          return {
            size: object.size,
            etag: object.httpEtag,
            body: () => object.body,
            close: () => object.body.cancel(),
          };
        },
      });
      const serve = async () => {
        const response = await handler(request);
        if (publishTokenBinding) response.headers.set("Grain-Publish-Index-Patches", "1");
        return response;
      };
      return cached ? cached(request, context, serve) : serve();
    },
  };
}

function publicationStore(bucket, path) {
  const read = async key => {
    const object = await bucket.get(path(key));
    return object ? { text: await object.text(), etag: object.httpEtag } : undefined;
  };
  const create = () => new Headers({ "If-None-Match": "*" });
  return {
    read,
    async has(key) { return Boolean(await bucket.head(path(key))); },
    async putFragment(key, text) {
      const written = await bucket.put(path(key), text, { onlyIf: create() });
      return Boolean(written) || (await read(key))?.text === text;
    },
    async commitManifest(text, base) {
      const onlyIf = base === null ? create() : new Headers({ "If-Match": base });
      const object = await bucket.put(path("manifest.json"), text, { onlyIf });
      return object?.httpEtag;
    },
  };
}
