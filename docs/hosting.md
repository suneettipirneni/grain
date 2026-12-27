# Host Graindoc API outputs

For large packages use [AQL in your route loader](articles.md). For a fully public snapshot set `outputs.model.path` to `dist/api/model.json`. Mount a handler at a base URL such as `/grain/`. It serves `model.json` with GET, HEAD and conditional ETag support.

## Next.js

Put this in `app/api/grain/[...artifact]/route.ts`. The filesystem source uses the Node.js runtime. [Next.js route handlers](https://nextjs.org/docs/app/getting-started/route-handlers)

```ts
import { createNextHandlers } from "@graindoc/server/next";
import { createDirectorySource } from "@graindoc/server/node";

export const runtime = "nodejs";
export const { GET, HEAD } = createNextHandlers({
  basePath: "/api/grain",
  source: createDirectorySource("dist/api"),
});
```

## TanStack Start

Use a splat route so the same handlers serve the model. Keep the filesystem source in server code, and ship the model directory with your Node process. [Server routes](https://tanstack.com/start/latest/docs/framework/react/guide/server-routes)

```ts
// src/routes/api/grain/$.ts
import { createFileRoute } from "@tanstack/react-router";
import { createTanStackStartHandlers } from "@graindoc/server/tanstack-start";
import { createDirectorySource } from "@graindoc/server/node";

export const Route = createFileRoute("/api/grain/$")({
  server: {
    handlers: createTanStackStartHandlers({
      basePath: "/api/grain",
      source: createDirectorySource("dist/api"),
    }),
  },
});
```

## Hono

Mount the handler under a matching path prefix. [Hono routing](https://hono.dev/docs/api/hono)

```ts
import { Hono } from "hono";
import { createHonoHandler } from "@graindoc/server/hono";
import { createDirectorySource } from "@graindoc/server/node";

const app = new Hono();
app.all("/grain/*", createHonoHandler({
  basePath: "/grain",
  source: createDirectorySource("dist/api"),
}));
export default app;
```

The default `@graindoc/server` entry point is a Web Fetch handler that also works with a custom storage source. Use it directly in a Fetch-compatible runtime, or pass the same source to either framework adapter. A source supplies a body factory, optional byte size, and an optional ETag for mutable files. For a separate browser origin, set `allowOrigin` or configure CORS on your host. Use `allowOrigin: "*"` for public, credential-free requests.

## Rust with Axum

Add `grain-server` and merge its router into your application. [Axum router nesting](https://docs.rs/axum/latest/axum/routing/struct.Router.html#method.nest)

```rs
use axum::Router;
use grain_server::Artifacts;

let app: Router = Router::new().nest("/grain", Artifacts::new("dist/api").router());
```

The workspace includes a runnable example.

```sh
cargo run -p grain-server --features example-server --example serve -- dist/api
```

## Cloudflare Workers with R2

Upload the generated files to an R2 bucket, retaining the relative paths. Replace model.json atomically. [Cloudflare R2 bindings](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)

```js
import { createCloudflareWorker } from "@graindoc/server/cloudflare";

export default createCloudflareWorker();
```

Bind the bucket as `GRAIN_DOCS` in `wrangler.jsonc`.

```jsonc
{
  "name": "api-docs",
  "main": "src/worker.js",
  "compatibility_date": "2026-12-06",
  "r2_buckets": [{ "binding": "GRAIN_DOCS", "bucket_name": "api-docs" }]
}
```

The adapter streams the objects from R2 and uses the standard Graindoc URLs and cache headers. Set `binding` for a different R2 binding, `prefix` for a directory inside the bucket, or `basePath` to mount the Worker below the URL root.

## Publish a model

Enable publishing explicitly in your Worker and add a secret with the same name in Wrangler.

```js
import { createCloudflareWorker } from "@graindoc/server/cloudflare";

export default createCloudflareWorker({ publishTokenBinding: "GRAIN_PUBLISH_TOKEN" });
```

Generate a fresh model, then run `grain-push dist/api https://docs.example.com/` with `GRAIN_PUBLISH_TOKEN` in the publisher’s environment. The command is included in `@graindoc/client`. An application can call `publishApiChanges` from `@graindoc/client/publish` with its own local artifact reader.

Identical models skip the upload. A changed model is validated and published with the previous revision’s ETag. A conflicting publish returns HTTP 409. Check the current release before trying again.

## Connect a client

The client reads `model.json` relative to the base URL.

```ts
import { createGrainClient } from "@graindoc/client";

const grain = createGrainClient("https://docs.example.com/grain");
const [id] = await grain.packages();
if (id) {
  const pkg = await grain.openPackage(id);
  const first = pkg?.children().find(entry => entry.symbol)?.symbol;
  const declaration = first && await grain.symbol(id, first.id);
}
```

In React 19, import `createGrainClient` and the API hooks from `@graindoc/react`. Use the hooks inside Suspense boundaries and create the client once so React can reuse its promises for shared requests. [React promise caching](https://react.dev/reference/react/use#caching-promises-for-client-components)

Use an absolute URL for server rendering. Browser-only callers can use a relative URL such as `/api/grain`.

For server rendering, `@graindoc/client/server` can call the local handler in process or read from a remote server. It can pass loaded artifacts to the browser so the React hooks reuse them on the initial view. [Server rendering setup](../packages/client/README.md#server-rendering)
