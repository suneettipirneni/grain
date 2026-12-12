# @grain/server

Serve generated Grain artifacts through a Web Fetch handler, with adapters for Next.js, Hono, and Cloudflare Workers. Mount the handler at a base URL and connect a Grain client to that same URL.

```js
import { createGrainHandler } from "@grain/server";
import { createDirectorySource } from "@grain/server/node";

export default createGrainHandler({
  basePath: "/grain",
  source: createDirectorySource("dist/api"),
});
```

For Next.js route handlers, import `createNextHandlers` from `@grain/server/next`. For Hono, mount the function returned by `createHonoHandler` from `@grain/server/hono`.

On Cloudflare Workers, export `createCloudflareWorker()` from `@grain/server/cloudflare` as the default Worker and bind the R2 bucket as `GRAIN_DOCS`.

A directory can contain the output of `grain fragment`, a single `model.json`, or both. You can also supply a source backed by object storage. [Hosting guide](../../docs/hosting.md)
