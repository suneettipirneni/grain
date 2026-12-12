# @graindocs/server

Serve generated Grain artifacts through a Web Fetch handler, with adapters for Next.js, TanStack Start, Hono, and Cloudflare Workers. Mount the handler at a base URL and connect a Grain client to that same URL.

This package serves existing artifacts in JavaScript. It needs no Rust runtime or CLI. Use [@graindocs/cli](../cli/README.md) to generate artifacts or [grain-server](../../crates/server/README.md) to serve them from Axum.

```js
import { createGrainHandler } from "@graindocs/server";
import { createDirectorySource } from "@graindocs/server/node";

export default createGrainHandler({
  basePath: "/grain",
  source: createDirectorySource("dist/api"),
});
```

For Next.js route handlers, import `createNextHandlers` from `@graindocs/server/next`. For TanStack Start, pass the handlers from [`@graindocs/server/tanstack-start`](../../docs/hosting.md#tanstack-start) to a splat route. For Hono, mount the function returned by `createHonoHandler` from `@graindocs/server/hono`.

On Cloudflare Workers, export `createCloudflareWorker()` from `@graindocs/server/cloudflare` as the default Worker and bind the R2 bucket as `GRAIN_DOCS`.

A directory can contain the output of `grain fragment`, a single `model.json`, or both. You can also supply a source backed by object storage. [Hosting guide](../../docs/hosting.md)
