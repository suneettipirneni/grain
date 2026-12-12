# Host Grain API outputs

Generate a fragmented model into a directory, then mount a read-only Grain handler at a URL such as `/grain/`. The same handler also serves a single-file model placed at `model.json` in that directory.

```sh
grain fragment site.api.json --output dist/api
```

The public routes are `manifest.json`, its package indexes, their declaration chunks, and `model.json` when present. The manifest and the single-file model revalidate. Content-addressed indexes and chunks are immutable. The adapters support GET, HEAD, and conditional requests with ETags. Clients use compact indexes when the manifest lists them. Regenerate and republish fragments to enable this for an existing dataset. Upgrade write-enabled Workers before publishing the new format through `grain-push`.

## Next.js

Put this in `app/api/grain/[...artifact]/route.ts`. The filesystem source uses the Node.js runtime. [Next.js route handlers](https://nextjs.org/docs/app/getting-started/route-handlers)

```ts
import { createNextHandlers } from "@graindocs/server/next";
import { createDirectorySource } from "@graindocs/server/node";

export const runtime = "nodejs";
export const { GET, HEAD } = createNextHandlers({
  basePath: "/api/grain",
  source: createDirectorySource("dist/api"),
});
```

## TanStack Start

Use a splat route so the same handlers serve the manifest and nested packages and chunks. Keep the filesystem source in server code, and ship the fragment directory with your Node process. [Server routes](https://tanstack.com/start/latest/docs/framework/react/guide/server-routes)

```ts
// src/routes/api/grain/$.ts
import { createFileRoute } from "@tanstack/react-router";
import { createTanStackStartHandlers } from "@graindocs/server/tanstack-start";
import { createDirectorySource } from "@graindocs/server/node";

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
import { createHonoHandler } from "@graindocs/server/hono";
import { createDirectorySource } from "@graindocs/server/node";

const app = new Hono();
app.all("/grain/*", createHonoHandler({
  basePath: "/grain",
  source: createDirectorySource("dist/api"),
}));
export default app;
```

The default `@graindocs/server` entry point is a Web Fetch handler that also works with a custom storage source. Use it directly in a Fetch-compatible runtime, or pass the same source to either framework adapter. A source supplies a body factory, optional byte size, and an optional ETag for mutable files. For a separate browser origin, set `allowOrigin` or configure CORS on your host. Use `allowOrigin: "*"` for public, credential-free requests.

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

Upload the generated files to an R2 bucket, retaining the relative paths. For a new release, upload the package indexes and chunks first, then replace the manifest. [Cloudflare R2 bindings](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)

```js
import { createCloudflareWorker } from "@graindocs/server/cloudflare";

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

The adapter streams the objects from R2 and uses the standard Grain URLs and cache headers. Set `binding` for a different R2 binding, `prefix` for a directory inside the bucket, or `basePath` to mount the Worker below the URL root.

For public documentation, set `cacheImmutable: true` to serve package indexes and declaration chunks up to 4 MiB from Cloudflare's Cache API after the first read in each data center. Manifest requests still read R2, so an incremental publish is visible as soon as its manifest changes. If you wrap the adapter in another Worker handler, pass the Cloudflare execution context as the third argument to `fetch` so it can populate the cache in the background. [Cloudflare Cache API](https://developers.cloudflare.com/workers/runtime-apis/cache/)

## Push incremental API changes

Enable publishing explicitly in your Worker and add a secret with the same name in Wrangler.

```js
import { createCloudflareWorker } from "@graindocs/server/cloudflare";

export default createCloudflareWorker({ publishTokenBinding: "GRAIN_PUBLISH_TOKEN" });
```

Generate a fresh fragment directory, then run `grain-push dist/api https://docs.example.com/` with `GRAIN_PUBLISH_TOKEN` in the publisher’s environment. The command is included in `@graindocs/client`. An application can call `publishApiChanges` from `@graindocs/client/publish` with its own local artifact reader.

The publisher compares the new manifest with the current server revision. It sends changed package indexes and chunks. A Worker that advertises index patch support can rebuild an index from its previous revision and an updated chunk table, saving the full index upload. The server checks the resulting digests and references, writes the new immutable files, and switches the manifest with an ETag precondition. A conflicting publish returns HTTP 409. Rerun the upload to reconcile against the new revision. Removing packages from the new manifest removes them from discovery. Previously published chunks remain available to readers with an older manifest.

## Connect a client

`@graindocs/client` discovers a fragment manifest and fetches package metadata as you navigate. It reads `model.json` if the manifest returns 404. It uses the same package and symbol methods for either format.

```ts
import { createGrainClient } from "@graindocs/client";

const grain = createGrainClient("https://docs.example.com/grain");
const [id] = await grain.packages();
if (id) {
  const pkg = await grain.openPackage(id);
  const first = pkg?.children().find(entry => entry.symbol)?.symbol;
  const declaration = first && await grain.symbol(id, first.id);
}
```

In React 19, import `createGrainClient` and the API hooks from `@graindocs/react`. Use the hooks inside Suspense boundaries and create the client once so React can reuse its promises for shared requests. [React promise caching](https://react.dev/reference/react/use#caching-promises-for-client-components)

Use an absolute URL for server rendering. Browser-only callers can use a relative URL such as `/api/grain`.

For server rendering, `@graindocs/client/server` can call the local handler in process or read from a remote server. It can pass loaded artifacts to the browser so the React hooks reuse them on the initial view. [Server rendering setup](../packages/client/README.md#server-rendering)
