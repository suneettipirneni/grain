# @graindoc/reference

Read a package on the server, then render as much of it as you like. Your application owns the routes, HTML, cache policy and storage.

## Read a declaration

```ts
import { openReference } from "@graindoc/reference/server";

const view = openReference(bytes);
const client = view.resolve("Client");
const methods = client?.children.filter(node => node.kind === "method");
const signature = view.resolve(["Client", "login"])?.signature.text;
```

Pass a `Uint8Array`, an `ArrayBuffer` or an opened pack. The view reads the index first and decompresses declarations on demand. Reuse the view for related reads. Pass a second argument to `resolve` such as `{ entryPoint: { path: "./v10" } }` to select another entry point. Use `view.lookup(path)` to inspect all overloads. Missing or ambiguous declarations return `undefined`.

The same synchronous reader works in a Hono handler, a Next.js server component or a TanStack Start server function. Keep the view on the server and send only the data you need. For example, a Fetch handler can return a standard response.

```ts
function getClient(bytes: ArrayBuffer) {
  const view = openReference(bytes);
  return view.resolve("Client")?.declaration;
}

export async function GET() {
  const client = getClient(await readPack());
  return client ? Response.json(client) : new Response(null, { status: 404 });
}
```

Here `readPack` is your file or storage read. If you already have a Grain fragment package, use its `resolve` method directly. For raw metadata and separate chunks, use `createPackageView(metadata, readChunk)` from `@graindoc/crawler`. The server entry uses `node:zlib` for synchronous decompression and requires Node compatibility on Workers. It has no React or framework imports.

## Query a package with Grain AQL

Use [Grain AQL (API Query Language)](../crawler/README.md#grain-aql-api-query-language) to choose the fields your route returns.

```ts
import { connect, select, symbols as s, membersOf, eq, Kind, Visibility } from "@graindoc/crawler/aql";

const db = connect();
db.attach(view);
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

Only the optional `/tanstack-start` entry needs TanStack Router. Its `docs.Navigation` supplies the link and navigation defaults. If you previously mounted standalone parts inside a TanStack router, wrap them in `docs.Navigation` to keep client-side navigation.

The root export contains the documentation renderers. `@graindoc/reference/worker.wasm` exports a WASI module for server-side extraction. The build and Cloudflare entry points supply the WASI imports and create fresh linear memory for each extraction. The browser fallback uses `@graindoc/wasm` in a module worker.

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

For public pages, set `streamAfterMs: false` on the Start adapter so headers can use the final lookup result. The default is private. Use the same headers callback on the home route.

```tsx
import { referenceHeaders } from "@graindoc/reference/tanstack-start";

const headers = referenceHeaders({
  latest: "public, max-age=0, s-maxage=300, stale-while-revalidate=300",
  pinned: "public, max-age=0, s-maxage=31536000",
});

export const Route = createFileRoute("/npm/$")({
  ...docs.routeOptions,
  headers,
  server: { handlers: { GET: async ({ request, next }) => (await serveOverview(request)) ?? next() } },
  component: () => <docs.Page {...Route.useLoaderData()} />,
});
```

The callback keeps pending, missing and inline results private. Use public policies only for pages that are identical for all visitors. The CDN owns HTML expiry and revalidation. Keep the default deployment-scoped cache so new bundles invalidate old HTML.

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

Pass `...site` to `createCloudflareAdapter` alongside your bindings. Keep the server function in the application so Start can compile it. In this example `worker` is the adapter exported by your server-only module.

```ts
import { createServerFn } from "@tanstack/react-start";
import { getRequestUrl } from "@tanstack/react-start/server";
import { createTanStackStartAdapter, validateReferenceHref } from "@graindoc/reference/tanstack-start";
import { site } from "./catalog";
import { worker } from "./worker.server";

const extract = createServerFn({ method: "GET" })
  .validator(validateReferenceHref)
  .handler(({ data }) => {
    const { pkg, selected, latest } = site.requireRelease(data);
    return worker.generate(pkg, selected, latest, getRequestUrl());
  });

export const docs = createTanStackStartAdapter({
  site,
  compiler: __EXTRACTOR__,
  development: import.meta.env.DEV,
  extract: href => extract({ data: href }),
});
```

Use the compiler digest from `@graindoc/reference/build` for the Vite define. Pass the same optional `decorate` callback to the server and Start adapters to customize decoded declarations. Supply a `Page` component to replace the default layout.

```tsx
import { createFileRoute } from "@tanstack/react-router";
import { docs } from "../docs";

export const Route = createFileRoute("/npm/$")({
  ...docs.routeOptions,
  component: () => <docs.Page {...Route.useLoaderData()} />,
});
```

Use `docs.homeOptions` in the index route. Spread `referenceSearch` from the Start entry point into `createRouter` to preserve repeated query keys. Wrap the shell and outlet in `<docs.Navigation>` to hold the current article during navigation. Inside that provider, `useActiveRelease(name)` gives search controls the matching hydrated release. For an `/open` route, use `ssr: false` and `beforeLoad: resolveRelease`.

Server reads stream after 40 ms by default. Set `streamAfterMs` to change this threshold. The adapter shares one extraction promise with Suspense. Only catalog releases reach server generation. Other exact releases can open in the browser.
