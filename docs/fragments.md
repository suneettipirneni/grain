# Fragmented API output

A fragmented model has a manifest, one metadata chunk per package, and batches of full declaration records. Read the metadata to build a package table of contents with its entry points, exported paths, symbol kinds, parent relationships, and release tiers. Read declaration chunks as readers open pages that need signatures, documentation, or relations.

```sh
graindoc fragment site.api.json --output dist/api
graindoc registry npm 'zod@4.1.12' --format fragments --minimum public --include-referenced -o dist/zod
```

Use `"fragments": { "path": "./dist/api", "minimum": "public", "include_referenced": true }` in a project’s `outputs` to write fragments directly alongside its other artifacts.

## Read the table of contents

```js
import { createFragmentCrawler } from "@graindoc/crawler";

const base = new URL("/api/", window.location.origin);
const load = async path => {
  const response = await fetch(new URL(path, base));
  if (!response.ok) throw new Error(`Unable to read ${path}`);
  return response.json();
};
const api = createFragmentCrawler(await load("manifest.json"), load);
const pkg = await api.openPackage("npm:zod@4.1.12");
const tableOfContents = pkg.children();
const entryPoints = pkg.entryPoints();
const first = tableOfContents.find(item => item.symbol)?.symbol;
const declaration = first && await pkg.symbol(first.id);
```

The loader is called with paths relative to `manifest.json`. It can read from an HTTP endpoint, a filesystem, or an object store. If its optional second argument is true, it may return `undefined` for a missing artifact so Graindoc can fall back to legacy metadata. The hosted client does this on HTTP 404. Loading the manifest and navigating package metadata takes no declaration reads. Concurrent requests for the same file share the load within one crawler instance, and a failed read can be retried.

## Wire format

The [fragment schema](../packages/model/schema-fragments-v1.json) is shipped as `@graindoc/model/schema-fragments-v1.json`.

- `manifest.json` has `fragment_version: 1`, `format_version: 1`, and `packages`. A package entry has `id` and `meta`, the relative path to its metadata. If the CLI can write a smaller index, it also includes `index`. Current Graindoc clients use that index automatically. Older readers use `meta`.
- A package entry may include `prefetch`, a table of likely chunk reads for larger declaration families. It maps ASCII-lowercased export paths encoded as JSON arrays to ordinals into its `chunks` list. The generator limits hints to 96 routes per package and four chunks per route. Hints refer to existing chunks and readers can still resolve a declaration through the complete index.
- The metadata file retains `id`, `language`, `exports`, `diagnostics`, and `extensions` from the package model. Its `symbols` array contains declaration summaries with stable symbol IDs and a zero-based `chunk` index into `chunks`.
- Each declaration chunk is a JSON array of full [Graindoc symbol records](format.md). Graindoc keeps declarations with their members and splits larger families at a 256 KiB JSON target. Families of up to 12 KiB share a chunk if they fit within 32 KiB in total, or use stable buckets of up to 32 KiB per chunk. A single declaration stays intact if it exceeds the target. Readers use the index to find each symbol's chunk.
- Metadata and declaration paths are content-addressed. Serve those files with a long cache lifetime if publishing through HTTP. Publish `manifest.json` last and revalidate it independently.

Regenerating an existing package with the new chunk layout writes new content-addressed files. Existing manifests keep pointing to their original files. Later edits can reuse chunks for unaffected declaration families.

The optional compact index is JSON with `index_version: 1`. The model package’s `parsePackageMeta` decodes either representation to the same data. The encodings share the same declaration chunks. The compact index uses a string table for symbol names, kinds, and path components. Its symbol rows store the ID, name ordinal, kind ordinal, path ordinals, parent, flags, overload, and chunk ordinal. The parent is a symbol ordinal, an external ID, or null. The low two flags bits encode visibility and the next two encode release in their schema order. Bits 4 and 5 indicate a hidden declaration and an ID that uses the package coordinate prefix. An integer export denotes a local symbol ordinal. A negative export encodes a type-only symbol as `-ordinal - 1`. Custom exports, such as aliases, condition-specific exports, and re-exports, retain their full records.

The [Next.js npm explorer](../apps/registry-docs/README.md) uses this layout for server-rendered package and symbol pages.

For a hosted site, use [the hosting adapters and client](hosting.md) to connect with a base URL instead of writing your own fragment loader.

On a declaration route, start `client.prefetch(id, path)` alongside `client.openPackage(id)` and continue with normal resolution. The client reuses matching in-flight chunk reads inside the same snapshot. A missing hint, older manifest, or failed speculative chunk read leaves the normal declaration lookup available. Metadata-only navigation still opens zero declaration chunks.

## Page indexes

`client.openRoute(packageId, publicPath)` opens an optional page index and starts its advertised chunk reads together. Its result is `{ package, scoped }`. The same API is available on the fragment crawler. It falls back to a complete package index for older datasets, unadvertised routes, and missing page artifacts. Other failures, including malformed metadata or HTTP 500, remain errors.

```js
const view = await client.openRoute("npm:discord.js@14.18.0", ["Client"]);
const pkg = view?.package;
const match = pkg?.lookup(["Client"])[0];
const declaration = match?.symbol && await pkg.symbol(match.symbol.id);
```

When `scoped` is true, the index contains the requested declaration family, its local inherited members and events, and the summaries and ancestors needed for their reference targets. Export aliases and conditions for retained symbols keep their canonical order. References in structured documentation and extension objects with a `target` ID are included. Cross-package references continue through the standard client resolver. A view's navigation is partial and its diagnostics are empty. Use `openPackage` for a complete table of contents, package diagnostics, or arbitrary traversal beyond that family. Opening either view never replaces the other's navigation, and both share declaration chunk reads within the snapshot.

The optional manifest `routes` map uses the same JSON-encoded, ASCII-folded public paths as prefetch hints. Values are content-addressed `packages/*.json` compact indexes. All entry-point conditions and case-sensitive declarations matching a folded path are included. Lookup still applies the normal case-sensitive path and entry-point rules. The generator selects from the bounded 96 hinted families and only writes views smaller than half of the canonical index. Routes requiring a cross-package reexport or glob root keep the canonical lookup path.

Each page index has its own compact chunk table pointing to existing declaration bodies. It omits unrelated chunk addresses, so an unrelated dedicated-chunk edit does not invalidate the page. No declaration bodies are duplicated. `grain-push` uploads the new page indexes before publishing the manifest and checks their summaries, exports, parent relationships and chunk ownership against the canonical package. Existing Node, Next, Hono, Workers and Axum artifact servers serve the same paths. Upgrade the publishing client and publishing server together when enabling page indexes.

Server dehydration includes opened page indexes. Inside [`GrainProvider`](../packages/react/README.md#server-rendering), `useApiRoute(packageId, publicPath)` suspends on the same client operation and can reuse those artifacts after hydration. Full-package navigation hooks keep using `openPackage`.

## Compact package overviews

Use `client.openOverview(packageId)` or `useApiOverview(packageId)` for a root sidebar. The returned `{ package, scoped }` view retains every root export and enough representative exports to preserve entry-point order, conditions, and visibility at every release tier. Read it with `package.children()`, `package.entryPoints()`, or `package.walk({ maxDepth: 1 })`. It shares declaration chunks with page views without requiring a full package index. Use `openPackage` when navigating the full nested hierarchy or reading diagnostics.

The manifest's optional `overview` field points to another compact `packages/*.json` index. Readers that do not use it continue opening the canonical metadata. The same missing-artifact fallback, publication validation, request isolation, and hydration rules apply. The Discord.js server adapter uses overviews for its sidebar and sitemap and page indexes for declarations, so a full navigation request cannot erase the page's index savings.
