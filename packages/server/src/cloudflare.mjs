import { createGrainHandler } from "./index.mjs";
import { createGrainPublishHandler } from "./publish.mjs";

export function createCloudflareWorker({
  binding = "GRAIN_DOCS", prefix = "", basePath = "/", allowOrigin, publishTokenBinding,
} = {}) {
  const directory = prefix.replace(/^\/+|\/+$/g, "");
  const path = key => directory ? `${directory}/${key}` : key;
  const publishPath = basePath.replace(/\/$/, "") + "/publish";
  return {
    async fetch(request, env) {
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
      return handler(request);
    },
  };
}

function publicationStore(bucket, path) {
  return {
    async commitModel(text, base) {
      const onlyIf = new Headers(base === null ? { "If-None-Match": "*" } : { "If-Match": base });
      const object = await bucket.put(path("model.json"), text, { onlyIf });
      return object?.httpEtag;
    },
  };
}
