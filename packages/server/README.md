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

## Hosted npm documentation

Use the precompiled Worker with a SQLite-backed Durable Object. Configure the
Worker export named `PackageDatabase` with SQLite storage. Cloudflare creates
each instance on first use. There is no R2 bucket or manual SQL migration.

```ts
// Worker entry point, alongside the framework's default fetch handler
export { PackageDatabase } from "@graindoc/server/worker";
```

```ts
// db.server.ts
import { openDatabase } from "@graindoc/server/worker";
import { createReferenceCatalog } from "@graindoc/server/catalog";

const home = { name: "discord.js", version: "14.29.0", entry: "." };
const site = createReferenceCatalog({ home, catalog: [home], pins: [home] });
export const db = openDatabase(site);
```

Use `referencePins(site.pins)` from `@graindoc/server/build` in Vite and bind
the built assets as `ASSETS`. Pinned versions use those assets. Latest resolves
at runtime. Run AQL through the database from trusted server functions only.
The Worker entry point uses Cloudflare loopback exports and needs the
`nodejs_compat` compatibility flag. Other hosts can use `connectDatabase`
and `PackageDatabase` from `@graindoc/server/sqlite` with their own storage.

## Query registry SQLite

The readers returned by `connectDatabase(site, binding)` in `@graindoc/server/sqlite` and `openDatabase(site)` in `@graindoc/server/worker` accept [the same package selections](../client/README.md) as local SQLite. Use the catalog name with `@latest` or an exact pin. The first query can import a missing registry snapshot. Local saved databases only read what you saved.

```ts
const api = db.package("discord-api-types@0.38.63", { path: "./v10" });
const members = await db.all(
  api.declarations.where({ parent: ownerId, minimumRelease: "internal", limit: 48 })
    .select({ id: true, name: true, kind: true })
);
```

Omitted conditions match all variants of the path. Pass `conditions: []` for the unconditional variant. Only execute trusted plans in the worker. Expose named, registered queries over HTTP.
