# @graindoc/server

Serve generated Graindoc artifacts through a Web Fetch handler, with adapters for Next.js, TanStack Start, Hono, and Cloudflare Workers. Mount the handler at a base URL and connect a Graindoc client to that same URL.

This package serves existing artifacts in JavaScript. It needs no Rust runtime or CLI. Use [@graindoc/cli](../cli/README.md) to generate artifacts or [grain-server](../../crates/server/README.md) to serve them from Axum.

```js
import { createGrainHandler } from "@graindoc/server";
import { createDirectorySource } from "@graindoc/server/node";

export default createGrainHandler({
  basePath: "/grain",
  source: createDirectorySource("dist/api"),
});
```

For Next.js route handlers, import `createNextHandlers` from `@graindoc/server/next`. For TanStack Start, pass the handlers from [`@graindoc/server/tanstack-start`](../../docs/hosting.md#tanstack-start) to a splat route. For Hono, mount the function returned by `createHonoHandler` from `@graindoc/server/hono`.

On Cloudflare Workers, export `createCloudflareWorker()` from `@graindoc/server/cloudflare` as the default Worker and bind the R2 bucket as `GRAIN_DOCS`.

A directory can contain the output of `graindoc fragment`, a single `model.json`, or both. You can also supply a source backed by object storage. [Hosting guide](../../docs/hosting.md)
