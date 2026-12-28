# @graindoc/server

## Read one npm article

Install `@graindoc/npm` on the server. Create the reader once in a server-only module. With Node 24 and a writable working directory, the default store lives in `.grain/npm`.

```ts
import { npmPackage } from "@graindoc/npm/store";

const docs = npmPackage("discord.js@14.29.0");

export async function loadArticle(symbol: string) {
  return docs.getArticle(symbol);
}

const result = await loadArticle("Client.login");
if (result?.status === "found") {
  console.log(result.declaration.signature.text);
}
```

The first read resolves and imports the release. Concurrent reads share that work. A failed import can retry on the next read. Pass `{ entryPoint: "./v10" }` for a subpath such as `discord-api-types@0.38.62`. Keep package names and versions in trusted server configuration.

A route loader can return the result directly. Map `undefined` to the framework’s missing-page response. For `status === "ambiguous"`, show `choices` and pass the chosen ID with the path on the next request. A found article contains the declaration, projected member signatures and summaries, and public link targets. The application owns its URLs.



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

A directory can contain a single `model.json`. You can also supply a source backed by object storage. [Hosting guide](../../docs/hosting.md)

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

Run `site.open(db, href).getArticle()` in the server loader. Opening a route validates the package against the catalog. A route reader resolves its release once and keeps the same snapshot across declaration, member and navigation reads. Open a new reader on the next request to refresh a latest alias. Only accept trusted AQL plans on the server.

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

The registry importer uses the same archive checks as the browser. It skips nested dependencies and unsafe paths. Optional JavaScript and declaration maps for comments are limited to 2 MiB per file and 8 MiB total.
