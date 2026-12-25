# @graindoc/client

Open a hosted Graindoc model with its base URL. The client discovers fragments automatically and loads symbol chunks only when you open a declaration. It can also read a server's single `model.json`.

```js
import { createGrainClient } from "@graindoc/client";

const grain = createGrainClient("https://docs.example.com/grain");
const [id] = await grain.packages();
if (id) {
  const book = await grain.openDeclaration(id, ["findBook"], { overload: 2 });
  if (book) console.log(book.symbol.signature.text);
}
```

## Typed catalogs

Run `graindoc typegen dist/api -o src/grain.gen.ts` against the dataset that you serve. A saved model file works too. In `src/reader.ts`, bind the module to a browser or server client.

```ts
import { bindCatalog, createGrainClient } from "@graindoc/client";
import { catalog } from "./grain.gen";

const api = bindCatalog(createGrainClient("/api"), catalog);
const title = await api.openDeclaration("@example/catalog", "Book.title");
const isbn = await api.lookupDeclaration("@example/catalog", ["findBook"], { overload: 2 });
```

The first argument accepts unique names and exact coordinates. The second offers that package’s public paths as dotted strings or tuples. A tuple preserves literal dots in a segment. The declaration methods also check kind, overload and entry point. When an export only exists on a subpath, supply its `entryPoint`. Keep conditions in the order emitted by the model.

Use `PackageName<typeof catalog>` and `SymbolPath<typeof catalog, "@example/catalog">` for application props. The original client is available as `api.client` for dynamic inputs, refresh and server dehydration. Calls share the original promises. The catalog does not validate a live deployment, so handle missing results and failures as usual. [Generate it during a build](../../docs/configuration.md#package-and-symbol-autocomplete).

## Look up a public path

Pass a package coordinate string or package ID and an array of path segments. Use `["Book", "title"]` for a member. Narrow the search with `entryPoint`, `minimumRelease`, `kind` or `overload`. The result contains the owning `package` and full `symbol`, including for re-exports. A scoped index can omit unrelated members.

Missing and ambiguous paths resolve to `undefined`. For an explanation, use `lookupDeclaration`. Its result distinguishes a missing package from an export that does not match your filters. An ambiguous result includes the candidate owners and symbol summaries. Transport and parsing failures reject the promise. Equivalent calls share a promise until `refresh()`, so a loader can start a read before React renders. For a server handoff, await the read before calling `dehydrate()`.

```ts
const result = await grain.lookupDeclaration("npm:@example/catalog@1.0.0", ["findBook"]);
switch (result.status) {
  case "found":
    console.log(result.declaration.symbol.signature.text);
    break;
  case "ambiguous":
    console.table(result.matches.map(({ symbol }) => ({ kind: symbol.kind, overload: symbol.overload })));
    break;
  case "missing-package":
    console.log(await grain.packages());
    break;
  case "missing-export":
    console.log("Check the path, entry point and release filter.");
}
```

Use the inferred factory return type or `HostedGrainClient` for the lookup methods and refresh notifications. Existing custom readers can continue to implement `GrainClient`.

`grain.subscribe(listener)` returns an unsubscribe function. `grain.getRevision()` advances on each refresh. React hooks subscribe automatically. Retained package objects and preloaded queries continue to describe their original snapshot.

Use `grain.resolve(packageId, reference)` to follow declaration references. A client shares requests within a snapshot. Call `grain.refresh()` before making new requests to pick up a newer manifest or retry a load. Browser-only clients can use relative base URLs. Use an absolute URL in server-side code, including server-rendered React.

Use `grain.resolveSummaries(packageId, reference)` to find a re-export's owning package and declaration summaries, including overloads. It can build cross-package navigation from the package indexes. Use `grain.symbol(match.package, match.symbol.id)` when opening the declaration itself.

## Server rendering

Create one `createGrainServerClient` per request and share it across the render. It accepts a Graindoc request handler for in-process access or an absolute URL for a separate server. Both forms accept per-request `headers` and an abort `signal`; the URL form also accepts a custom `fetch`.

```ts
import { createGrainServerClient } from "@graindoc/client/server";
import type { PackageId, SymbolId } from "@graindoc/model";
import { handleGrain } from "./grain-handler";

export async function loadDeclaration(pkg: PackageId, id: SymbolId) {
  const grain = createGrainServerClient(handleGrain, { basePath: "/api/grain" });
  const declaration = await grain.symbol(pkg, id);
  return { declaration, initialState: grain.dehydrate() };
}
```

For server-only pages, await the client methods and render their results. For an interactive page, pass `initialState` through your framework's prop serialization to `createGrainClient(baseUrl, { initialState })`. The browser can reuse the manifest, metadata, and chunks the server loaded, then fetch additional fragments on demand. The state carries complete artifacts, so send it to readers who can access those artifacts. A single-file model is transferred as one artifact. Calling `refresh()` clears the seeded snapshot and reads the current dataset again.

In React Server Components, you can share a server client across the request by wrapping its factory in `cache()`. [React request caching](https://react.dev/reference/react/cache) · [React hydration example](../react/README.md#server-rendering)

## Open a declaration page

Use `await grain.openRoute(packageId, ["Client"])` when the public path is known. It returns `{ package, scoped }`, loading a smaller page index when one is advertised. Resolve the export with `package.lookup(path)`, then load its declaration with `package.symbol(id)`. The client handles chunk prefetching, fallback, deduplication and SSR hydration.

A scoped view contains the declaration family and its reference summaries. Use `openPackage` for complete navigation or diagnostics. `grain.symbol` and the global reference resolvers retain their full-package behavior. See [page index semantics](../../docs/fragments.md#page-indexes).

For a root sidebar, `await grain.openOverview(packageId)` returns the same `{ package, scoped }` shape. Its navigation preserves root exports, entry-point conditions and release filtering. Use it alongside `openRoute` so rendering a sidebar does not reopen the full index. Traverse it with `children()` or `walk({ maxDepth: 1 })`.

## Traverse a saved package

Use `packageReader` for common lookups. Pass the database or a pinned reader and a coordinate or `PackageId`. Creating the reader does no I/O. It shares the database you already own and has no separate cache or close step.

```ts
import { packageReader } from "@graindoc/client/helpers"

const pkg = packageReader(db, "discord.js@14.28.1")
const matches = await pkg.findExports(["Client"])
const choices = matches.flatMap(group => group.declarations)

if (choices.length === 1) {
  const owner = await pkg.getDeclaration(choices[0].id)
  const members = await pkg.getChildren(choices[0].id, { limit: 48 })
  if (owner) {
    const targets = await pkg.getSignatureTargets(owner.signature)
    console.log(owner.name, members.length, targets.length)
  }
}
```

Keep all candidates when several bindings or overloads match. A missing declaration returns `undefined`. Use `getDeclarations(ids)` for one summary per requested ID, preserving duplicates and `null` slots. Both batch and child reads accept `{ select: { id: true, signature: { text: true } } }` for specific fields or `{ select: true }` for complete model symbols.

| Operation | What it reads |
| --- | --- |
| `getPackage()` | Metadata, language, resolved identity and saved entries. |
| `getPackageIndex()` | Metadata plus all export routes and declaration summaries in scope, suitable for navigation. No bodies or chunk manifest. |
| `findExports(path)` and `getExportPaths(ids)` | Public binding candidates or public paths and aliases, with entry conditions. |
| `getChildren(id)` and `getAncestors(id)` | Immediate owned declarations or lexical owners, nearest first. Ancestors follow parent IDs one lookup at a time and stop at a cycle, an inaccessible parent or `maxDepth` (default 32). Class inheritance is a separate relationship. |
| `getSignatureTargets(signature)` | One batch of distinct, accessible local declaration IDs from excerpt and signature references. External links and unresolved spellings stay on the signature. |

All helper methods cover every saved entry by default, including models without exports. If several saved models match, pass an explicit `entryPoint` to disambiguate. Use `{ entryPoint: "." }` for the root alone or `{ entryPoint: { path: "./v10", conditions: [] } }` for one unconditional entry. The equivalent release-wide AQL scope is `db.package(spec, { allEntries: true })`. Use exact versions or a pinned reader when a series of reads must observe the same release.

Set `minimumRelease: "internal"` on the reader to include internal declarations and index rows. The two public path lookups stay public. Use AQL directly for other policies, custom joins or filters on the same database. Remote readers still require each underlying query to be registered explicitly.

## Saved releases and nested AQL selections

See the [SQLite walkthrough](../../apps/docs/content/docs/local-database.mdx) for Node, browser workers, pins and React. Pass a file or an open Node SQLite connection to `sqlite` from `@graindoc/client/sqlite`. A caller-owned connection stays open. Browser applications pass the initialized sql.js module to `sqlite` from `@graindoc/client/browser`.

Use `serveQueries(db, { login })` from `@graindoc/client/remote` to create a Fetch handler for an explicit set of query objects. The browser uses `remote(url, { login })` with the same registry. Share a source module defining the selections with `packageQuery(spec).exports` from `@graindoc/client/database`. Only a registered name is sent. The host must enforce authorization. Keep registries versioned with the client.

The installed `grain-check grain.sqlite releases.json guide.mdx` command reads a saved database without downloading packages. A config such as `{"candidate":{"djs":"discord.js@14.28.1"}}` maps guide aliases to releases. Add a `baseline` map to report the previous status on failures. The scanner supports single-line literal `<ApiLink to="djs:Client.login" />`, `<ApiSignature>` and literal package/symbol attributes outside fenced examples. It does not evaluate expressions. Unresolved references exit with code 1. A malformed invocation or a guide set without recognized references exits with code 2.

### Select declarations and their children

```ts
const api = db.package("discord.js@14.28.1")
const declarations = await db.all(
  api.declarations.where({ name: "Client" }).select({
    id: true,
    name: true,
    signature: { text: true, references: true },
    children: { id: true, name: true, kind: true },
  }),
)
```

The name is exact and case-sensitive. You get every matching public declaration in model order. Use `api.exports.where({ path: ["Client"] })` to look up a public spelling that might be an alias.

Each `children` selection follows one level of declaration ownership. A child can lack an export. Inherited members and names exported under a path are separate relationships. Select `children` again inside the child fields to follow another level. Each level batches all its owners in one SQLite statement. A missing child list is an empty array.

Select `signature.references` for reference targets. To link portions of a signature, select `signature: { text: true, excerpt_references: true }` instead. The excerpt references carry spelling and optional UTF-8 byte spans in that text.

### Read a pinned package without loading navigation

```ts
const reader = db.snapshot("published")
const pkg = reader.package("discord.js@14.28.1")
const linked = { text: true, excerpt_references: true } as const

const members = await reader.all(
  pkg.declarations.where({ parent: ownerId }).select({ id: true, kind: true })
)
const ids = members.slice(0, 48).map(member => member.id)
const previews = await reader.all(
  pkg.declarations.where({ ids }).select({ id: true, signature: linked })
)
const aliases = await reader.all(
  pkg.exports.where({ ids }).select({
    path: true, entryPoint: true, conditions: true, symbolId: true, declarations: { id: true }
  })
)
```

Use `all` for collections. ID selections preserve input order and repetitions, returning `null` for missing or inaccessible declarations. Parent selections take one owner ID or a list, returning immediate owned declarations once in model order. Export selections return public paths and matching declarations, so one ID can have many aliases or none. A path under `exports.where({ parent: ["Client"] })` is independent of declaration ownership.

### Read an internal reference without publishing a route

A public signature can mention a declaration marked `release: "internal"`. Keep the signature’s original text and spans. For a preview, opt into that release on the declaration query alone. Continue looking up links with the default public policy.

```ts
const api = db.package("discord.js@14.28.1");
const previews = await db.all(
  api.declarations.where({ ids, minimumRelease: "internal" })
    .select({ id: true, signature: { text: true, excerpt_references: true } })
);
const links = await db.all(api.exports.where({ ids }).select({ path: true, symbolId: true }));
```

The threshold includes the chosen level and higher levels in the order `internal`, `alpha`, `beta`, `public`. Each selection defaults to `public`. Nested declarations and children inherit the threshold. Every level excludes hidden, private and protected declarations. Export queries also check the route’s release. Register each remote operation explicitly on the server.

Use `api.declarations.where({ parent: ownerId, limit: 48 }).select()` to read up to 48 complete model symbols in model order. Project fields for summaries. Ordered ID slots cannot be truncated. Use `api.declarations.select({ id: true, symbolId: true })` to list declarations for an entry.

For a release-wide index, use `db.package(spec, { allEntries: true })`. This also lets you inspect declarations in a model with no exports, whose stored entries are empty. Enumerating several saved variants may return the same ID more than once. Narrow to one variant for ID lookups. Older saved databases derive missing release and binding information from their saved navigation on first use. No network request or rewrite is required.


Use `reader.all(pkg.select({ entries: true, metadata: true }))` to discover the stored entry points and optional npm metadata. Without an explicit entry this package selection lists all stored variants. Declaration and export selections default to the root entry. Pass a resolved entry to `reader.package(spec, entry)` when you need an exact branch. See the [walkthrough](../../apps/docs/content/docs/local-database.mdx) for visibility, legacy databases and conditional copies.
