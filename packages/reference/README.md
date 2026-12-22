# @graindoc/reference

Precompiled React components for TanStack Router, API reference styles and a WASI package extractor. Consumers need no Rust toolchain and no TypeScript source loader.

Install with React 19, TanStack Router and Tailwind CSS 4. Import `@graindoc/reference/styles.css` from your Tailwind entry point. Render links inside a TanStack Router provider. Use a search parser and serializer that preserve repeated `symbol` and `condition` keys.

```tsx
import { DocsLink } from "@graindoc/reference/components/docs-link";

export function ClientLink() {
  return <DocsLink href="/npm/discord.js?symbol=Client">Client</DocsLink>;
}
```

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

`@graindoc/reference/traversal` works without React. Given a loaded class and a synchronous symbol reader, iterate each local base once, nearest first.

```ts
import { baseClasses, canOverride, methodKey } from "@graindoc/reference/traversal";

for (const parent of baseClasses(owner, id => symbols.get(id))) {
  for (const method of membersOf(parent.id).filter(canOverride)) {
    console.log(parent.name, methodKey(method));
  }
}
```

`baseClass(owner)` returns the immediate target ID. `memberEntries(props)` merges direct and inherited entries with their destinations. For React, `useMembers(props, filter, fallback?)` from `@graindoc/reference/member-data` resolves visible rows with signatures, summaries and origin labels under Suspense. The optional fallback takes the package name, exact version and member path. Use `memberSummary(text)` separately for a short description. Pass `layoutSignature` from `@graindoc/reference/signature-layout` to `DocsProvider` for line breaks that preserve linked fragments.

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

The following row uses your own ordering and keeps the signature optional. The list, item, body, heading, name, signature, origin and description parts support Base UI’s `render` prop. Use `MemberLink` inside a TanStack router or `MemberRow` for a static row.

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
