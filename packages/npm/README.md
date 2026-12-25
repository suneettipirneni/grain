# @graindoc/npm

Query public npm releases with [Grain AQL](../aql). You control which packages the database can access. Grain downloads and parses declarations without installing the packages or executing their JavaScript.

```sh
pnpm add @graindoc/npm @graindoc/aql
```

## Resolve a tag

```ts
import { resolveNpmRelease } from "@graindoc/npm";

const id = await resolveNpmRelease({ ecosystem: "npm", name: "discord.js", version: "latest" });
```

Tags use one metadata request. Exact versions return immediately. This operation skips archive downloads, extraction and storage.

## Query a release

```ts
import { Method, Package, eq, select } from "@graindoc/aql";
import { createNpmDatabase } from "@graindoc/npm";

const releases = [
  { name: "discord.js", version: "14.28.1", alias: "current" },
  { name: "discord.js", version: "14.27.0", alias: "previous" },
];
const db = createNpmDatabase(releases);
const current = select(Package).where(eq(Package.alias, "current"));
const methods = select(Method).from(current.membersOf("Client"));
const login = methods.where(eq(Method.name, "login"));
console.log(await db.get(login));
console.log(await db.all(select({ metadata: Package.metadata }).from(current)));
```

Use `get` for one row, `all` for all matches and `batch` for the first row of each statement. The same AQL statements work in all three environments. Use a package scope on each side of a join to compare releases. Unscoped queries cover the entire catalog.

- Supply a name and an exact version or tag. The default is `latest`. The default alias is `name@version` using the requested version. Give each entry a unique alias when selecting multiple entry points from a release.
- To select a subpath, supply `entryPoint: { path: "./v10" }`. Use `conditions: ["import"]` inside the entry point to select conditional exports.
- `select(Package)` resolves versions without downloading archives. Project `Package.metadata` for details, dependency ranges, the selected entry and available entry points. A release without usable declarations has a metadata `message` and no declaration rows.
- npm archives must come from the public registry without redirects. Grain verifies supplied integrity and caps compressed archives at 32 MiB, unpacked data at 96 MiB and declarations at 24 MiB.
- When declarations are missing, Grain tries a matching `@types` release, preferring the same minor and then the same major. The model keeps the requested identity. The exported `NpmMetadata` type adds the optional `declarations` provider and `simplified` flag for TypeScript fallback when WASM extraction fails.

## Browser worker

With Vite, set `worker.format` to `"es"` for dynamic compiler imports. A different bundler can supply a module worker that imports `@graindoc/npm/worker`.

```ts
import { createNpmWorker } from "@graindoc/npm/browser";
import NpmWorker from "@graindoc/npm/worker?worker";

const worker = createNpmWorker(() => new NpmWorker());
const browser = worker.database(releases);
console.log(await browser.get(login));
worker.stop();
```

Share one worker across pages. It starts on the first query and only sends AQL results to the page. It retains up to four catalogs, stops after three idle minutes and times out after 60 seconds per job. A new query restarts a stopped worker. Pin exact versions if tags must stay fixed across restarts or cache eviction.

## Save to an existing SQLite database

Pass an open synchronous SQLite connection. The caller owns the connection and can keep using it after the import.

```ts
import { DatabaseSync } from "node:sqlite";
import { openNpmDatabase, saveNpmPackages } from "@graindoc/npm/sqlite";

const sqlite = new DatabaseSync("app.sqlite");
try {
  await saveNpmPackages(sqlite, releases);
  const offline = openNpmDatabase(sqlite);
  console.log(await offline.get(login));
} finally {
  sqlite.close();
}
```

Save once, then call `openNpmDatabase` on later runs, including on a read-only connection. It discovers saved aliases when opened and loads declaration chunks on demand. AQL evaluates queries in JavaScript. SQLite stores the index and declaration bodies in `grain_npm_packages` and `grain_npm_chunks`.

Imports fetch the requested releases before opening a savepoint. An unavailable declaration entry or a duplicate alias fails the whole import. Existing snapshots stay intact. Use a new alias for a newer release. The importer preserves the application's schema version and any enclosing transaction.

## Explicit extraction

`await extract("discord.js@14.28.1")` from `@graindoc/npm` returns a portable Grain model in memory. The explicit `npm:` prefix is also supported. An optional second argument selects a subpath or entry point. For a separate persistence step call `await db.save(model)` on the [SQLite client](../client/README.md). This workflow keeps registry access out of AQL reads. The existing lazy catalog APIs retain their behavior.

The npm importer skips TypeScript compiler diagnostics to avoid exhausting the browser stack on large packages. If the compiler cannot read a package, check `model.packages[0].extensions?.["grain.npm"]?.simplified` before saving. A simplified result can lack overloads and reference spans. Keep any complete snapshot until a new extraction succeeds.

After a WASM trap, run the next import in a fresh worker. The trapped compiler instance cannot safely be reused. For workspace development, build `@graindoc/wasm` before running the npm package tests.
