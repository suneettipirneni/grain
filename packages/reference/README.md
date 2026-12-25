# @graindoc/reference

Read a package on the server, then render as much of it as you like. Your application owns the routes, HTML, cache policy and storage.

## Query a package with Grain AQL

Use [Grain AQL (API Query Language)](../crawler/README.md#grain-aql-api-query-language) to choose the fields your route returns.

```ts
import { openReference } from "@graindoc/reference/server";
import { connect, select, symbols as s, membersOf, eq, Kind, Visibility } from "@graindoc/crawler/aql";

const db = connect();
db.attach(openReference(bytes));
const methods = select({ name: s.name, signature: s.signature })
  .from(membersOf("Client"))
  .where(eq(s.kind, Kind.Method), eq(s.visibility, Visibility.Public));

const rows = await db.all(methods);
db.close();
```

Attach the index returned by `openReference` once per connection. Project just `{ name: s.name }` to avoid decompressing declarations. Adding signatures reads blocks containing matches and reuses them across subsequent calls. Use `openReference(bytes, { mode: "eager" })` to decode all blocks up front. Both modes take a complete pack and execute on the calling thread.

After building the package, run `node --expose-gc bench/reads.mjs discord.js.pack discord-api-types.pack` with pinned packs to compare modes. The benchmark excludes file I/O, checks every declaration for equality and reports median timings from fresh views. Query and tree times are cumulative from opening. The full scan uses a separate fresh view.

## Render with React

Use React 19 and import `@graindoc/reference/styles.css` from a Tailwind CSS 4 entry point for the supplied styles. Ordinary anchors work without a provider. Use Base UI's `render` prop to change one element.

```tsx
import { DocsLink } from "@graindoc/reference";
import { MemberRow, MemberName } from "@graindoc/reference/members";

export function ClientLink() {
  return (
    <MemberRow render={<DocsLink href="/api/client" />}>
      <MemberName>Client</MemberName>
    </MemberRow>
  );
}
```

For site-wide client routing, pass a link component and an optional navigation function to `DocsProvider` in your client shell. External URLs and downloads retain native anchors. Nested providers inherit these choices.

```tsx
<DocsProvider Link={Link} navigate={(href, options) =>
  options?.replace ? router.replace(href) : router.push(href)
}>
  {children}
</DocsProvider>
```

In v2, replace the removed `/tanstack-start` adapter with your own route loaders. Pass your router link and navigation callback to `DocsProvider`.

## Build pinned releases

Use `referencePins(pins)` in the Vite plugins array. It emits immutable packs, compressed indexes and a Cloudflare `_headers` file for the client build. Supply one entry per package version. Keep floating tags out of this list.

```ts
import { compiler, referencePins } from "@graindoc/reference/build";
import { pinnedAsset } from "@graindoc/reference/paths";

const pins = [{ name: "discord.js", version: "14.28.1", entry: ".", includeSources: true }];
const plugin = referencePins(pins);
const overviewPath = pinnedAsset(pins[0], compiler) + ".html";
```

Use `tanstackStart(referencePages(pins))` with `referencePages` from the build entry point. Pass the same compiler digest into the Worker via Vite defines. For other build systems, `await buildPin(pin)` returns the pack and index bytes. `includeSources` enables JS source lookup even without a declaration map.

## Cache on Cloudflare

Use Node compatibility for gzip. Instantiate once in your Worker entry. The catalog lists the packages allowed to resolve latest. The pinned package lookup returns a pin or undefined for an unknown pathname.

```ts
import { createCloudflareAdapter } from "@graindoc/reference/cloudflare";
import wasm from "@graindoc/reference/worker.wasm";
import { env } from "cloudflare:workers";

const docs = createCloudflareAdapter({
  catalog, pinnedPackage, wasm,
  compiler: __EXTRACTOR__,
  bucket: env.DOCS, assets: env.ASSETS,
});
export const { serveOverview, servePack } = docs;
```

Call `docs.generate(pin, selection, latest, requestUrl)` in the server loader. Use the same pin from the catalog or pinned route lookup. Pass the returned wire snapshot to `hydrateReference` from `@graindoc/reference/release`. Mount `docs.servePack(name, request)` at `/packs/:name` for browser downloads. Omit assets during development to generate pins on demand.

Use the default TanStack Start server entry. Enable Workers Cache with `worker.cache.enabled` in the cf configuration. Replace the legacy `handle` wrapper with a GET handler on the package route. Omit the old `build`, `caches` and `waitUntil` options. R2 stores extracted packs by compiler, version and npm integrity. An unsuccessful write returns the pack inline.

Set Cache-Control in your route headers callback after the lookup completes. Keep missing, fallback, pending and personalized results private.

## Traverse members

Use `symbolTree(view)` from `@graindoc/crawler` to navigate symbols directly. The tree reads parent and child summaries without loading declaration chunks. Read `node.declaration` for details on a local index or `await view.symbol(node.id)` with remote storage.

The `/members` entry exports the data helpers alongside the UI. `memberEntries(props)` merges direct and inherited entries with their destinations. Filter or reorder these summaries before resolving the visible rows.

```tsx
const entries = memberEntries(props).filter(entry => !entry.inherited);
const rows = useMemberRows(props, entries.slice(0, 20));
```

Each row retains its underlying symbol when available. For React, `useMembers(props, filter, fallback?)` from `@graindoc/reference/member-data` resolves visible rows with signatures, summaries and origin labels under Suspense. The optional fallback takes the package name, exact version and member path. Use `memberSummary(text)` separately for a short description. Pass `layoutSignature` from `@graindoc/reference/signature-layout` to `DocsProvider` for line breaks that preserve linked fragments.

## Compose a page

Use `ReferencePage` for the default three-column view. Use the same data props with `ReferenceRoot` when you want to own the layout. Children can be omitted, moved or replaced. Layout parts pass through native props and expose stable `data-slot` selectors.

```tsx
import {
  ReferenceRoot, ReferenceGrid, ReferenceSidebar, ReferenceHeader,
  ReferenceNavigation, ReferenceContent, ReferenceToolbar, ReferenceBreadcrumbs,
  ReferenceBody, ReferenceOutline, useReferencePage, type ReferencePageProps,
} from "@graindoc/reference/layout";

function PackageVersion() {
  const { id } = useReferencePage();
  return <small>{id.version}</small>;
}

export function ApiPage(props: ReferencePageProps) {
  return (
    <ReferenceRoot {...props}>
      <ReferenceGrid>
        <ReferenceSidebar>
          <ReferenceHeader />
          <ReferenceNavigation />
        </ReferenceSidebar>
        <ReferenceContent>
          <ReferenceToolbar>
            <ReferenceBreadcrumbs />
            <PackageVersion />
          </ReferenceToolbar>
          <ReferenceBody />
        </ReferenceContent>
        <ReferenceOutline />
      </ReferenceGrid>
    </ReferenceRoot>
  );
}
```

`ReferenceRoot` provides the resolved symbol, package, view and link helpers through `useReferencePage()`. `ReferenceSidebar`, `ReferenceToolbar`, `ReferenceContent` and `ReferenceOutline` render defaults when children are omitted. Pass explicit children to replace their contents. `ReferenceBody` handles the overview, declarations, Suspense and adjacent exports.

## Customize members and declarations

The following row uses your own ordering and keeps the signature optional. The list, item, body, heading, name, signature, origin and description parts support Base UI’s `render` prop. Use `MemberLink` for an anchor or `MemberRow` for a static row. Both support `render`.

```tsx
import {
  MemberList, MemberItem, MemberLink, MemberBody, MemberHeading, MemberName,
  MemberSignature, MemberOrigin, MemberDescription, ReferenceOptions, type MemberListProps,
} from "@graindoc/reference/members";
import { ReferencePage, type ReferencePageProps } from "@graindoc/reference/layout";

function CompactMembers({ entries, href }: MemberListProps) {
  return (
    <MemberList>
      {entries.map((entry, index) => (
        <MemberItem key={index}>
          <MemberLink href={href(entry)}>
            <MemberBody>
              <MemberHeading>
                <MemberName>{entry.export.path.at(-1)}</MemberName>
              </MemberHeading>
              <MemberDescription render={<small />}>{entry.symbol?.kind}</MemberDescription>
            </MemberBody>
          </MemberLink>
        </MemberItem>
      ))}
    </MemberList>
  );
}

export function CompactPage(props: ReferencePageProps) {
  return (
    <ReferenceOptions value={{ MemberList: CompactMembers }}>
      <ReferencePage {...props} />
    </ReferenceOptions>
  );
}
```

A custom member list receives the owner, entries, view and link helpers. Include `owner.inherited_members` when you want inherited rows. Use `MemberOrigin` for inherited or overridden labels and `MemberSignature` for the full signature.

Set `Declaration` on `ReferenceOptions` to replace the article while retaining the page shell. Its `DeclarationProps` include the symbol, view, overloads and link helpers. The package root exports `SymbolName`, `Documentation`, `Signature`, `Parameter`, `Returns`, `Source` and the other individual model renderers. The `/events`, `/package` and `/declaration` subpaths expose complete sections for custom layouts.

## TanStack Start

Define a shared catalog in a module that both the server and client can import. The home pin selects the default package and symbol. Each catalog entry supports runtime latest resolution. An optional `pins` array can include additional exact versions.

```ts
import { createReferenceCatalog } from "@graindoc/reference/catalog";

const home = { name: "discord.js", version: "14.28.1", entry: ".", path: "Client" };
export const site = createReferenceCatalog({ catalog: [home], home });
```

Import `validateReferenceHref` from `@graindoc/reference/catalog` for the server function validator. Call `site.requireRelease(href)` on the server before opening a release. In the application route, call your server function directly.

```ts
loader: ({ location }) => getPage({ data: location.href })
```

For the home route pass `site.homeReference`. Own redirects, search serialization, response headers and page metadata in the application. Preserve repeated symbol and condition parameters.

### Query a selection during SSR

Call `adapter.open(pin, selected, latest, url)` in a server function to reuse the
request's package. Attach the returned `view` to an AQL connection and filter
by `symbolId` to respect aliases and overloads. Overviews and unresolved paths
have no symbol ID. Return only `data` and any serializable projections. Use the projected description in your route head.
Use `adapter.generate` if you only need the normal loader data.

Reference renders the inheritance tree inside its own Suspense boundary. Applications
can preload the selected declaration using AQL. Ancestor signatures are queried as
the tree renders, so no separate ancestry preload is required.

## Query hosted SQLite

Create one `PackageDatabase` per npm package in your SQLite-backed Durable Object. Give it the storage binding and the same compiler, WASM module and optional assets binding you use for pinned builds. Forward its `query` method through trusted server RPC only. Validate user input and build AQL statements on the server.

```ts
import { connectDatabase } from "@graindoc/reference/sqlite";
import { Declaration, Export, Package, eq, inArray, on, select } from "@graindoc/crawler/aql";

const db = connectDatabase(site, name => namespace.getByName(name));
const releaseQuery = select(Package).where(eq(Package.alias, "/npm/discord.js/latest"));
const binding = select(Export).from(releaseQuery).where(eq(Export.path, ["Client", "login"]));
const match = await db.get(binding.innerJoin(select(Declaration).from(releaseQuery), on(Export.symbolId, Declaration.symbolId)));
const related = await db.all(select(Declaration).from(releaseQuery).where(inArray(Declaration.id, ids)));
const pkg = await db.get(select({ key: Package.alias, metadata: Package.metadata }).from(releaseQuery));
```

Export the connection once from a server module. Pass a catalog and a function that resolves a SQLite-backed namespace binding by package name. AQL package aliases are canonical package URIs such as `/npm/discord.js/latest` and `/npm/@discordjs/rest/2.6.3`. Explicit name and alias filters prune unrelated releases before opening storage. The first read imports missing releases. Existing releases gain relational indexes on demand. Use `referencePins(pins, { emitIndex: false })` when all reads go through AQL.

For rendering, call `fromRows({ pkg, exports, declarations })` from `@graindoc/reference/release` with the fields in `ReferenceRows`. Include the package name, version, ecosystem and metadata. Select the export paths and declaration summaries separately. Call `bindDeclarations(reference, read, { initial, decorate })` to attach a reader for up to 256 IDs. Return typed declaration objects directly from the reader in any order. Supply the selected declaration as `initial` after any decoration to skip a duplicate read.

### Registry SQLite selections

The `@graindoc/reference/sqlite` entry point ships the same reader as `@graindoc/server/sqlite`. With `connectDatabase(site, binding)`, use the [stored AQL examples](../client/README.md) for projected fields, ordered declaration IDs and per-query release thresholds. Existing relational statements continue to work.
