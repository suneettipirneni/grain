# @graindoc/react

If you have a JSON file in your app, start with [the local model hooks](#models-already-in-memory). For data loaded from a URL, start with one shared client.

## Read a public declaration in React 19

```tsx
"use client";

import { GrainProvider, useApiDeclaration } from "@graindoc/react";

function Signature({ overload }: { overload: number }) {
  const view = useApiDeclaration("npm:@example/catalog@1.0.0", ["findBook"], { overload });
  if (!view) return <p>Choose a valid overload.</p>;
  return <><pre>{view.signature.text}</pre><p>{view.documentation.summary}</p></>;
}

export function Reader() {
  return (
    <GrainProvider
      baseUrl="/sample"
      fallback={<p role="status">Loading…</p>}
      errorFallback={({ retry }) => <button onClick={retry}>Try again</button>}
    >
      <Signature overload={2} />
    </GrainProvider>
  );
}
```

Point `baseUrl` at the directory containing `manifest.json` or `model.json`. A URL-based provider creates a client above a Suspense boundary. Relative URLs render the fallback until hydration. For server rendering use an absolute URL and pass `initialState` from a request-scoped client. Keep custom `fetch` and `initialState` references stable.

When a request fails, the optional browser error boundary receives `{ error, retry }`. Retry calls `client.refresh()` and remounts the failed subtree. Omit `errorFallback` to use the host application's boundary. Mounted hosted hooks subscribe to refreshes. Recreate preloaded queries after refreshing.

| Read | Result |
| --- | --- |
| `useApiPackages()` | Available package IDs |
| `useApiPackage(id)` | Complete package index and lookup methods |
| `useApiDeclaration(id, ["Book", "title"])` | Full view for a unique export. Use `overload`, `kind`, `entryPoint` or `minimumRelease` to narrow a match |
| `useApiLookup(id, ["findBook"])` | A discriminated result with `view` when found, `matches` when ambiguous, or a missing package or export status |
| `useApiNavigation(id, { path })` | All matches and children, including competing overloads |
| `useApiSymbol(id, target)` | View by symbol ID. An absent ID skips the request |
| `useApiReferenceSummaries(id, reference)` | Candidate owners and summaries without fetching bodies |
| `useApiReference(id, reference)` | One unambiguous symbol |

These hooks read the nearest provider. Each also accepts an explicit client as its first argument, which takes precedence. Use `useGrainClient()` to access the shared client in a component, for example to refresh it from a button. A nested provider can supply a different dataset.

## Typed hooks

Run `graindoc typegen dist/api -o src/grain.gen.ts` after generating the fragments. Put this component in `src` and render it under your existing provider.

```tsx
"use client";

import { createApiHooks } from "@graindoc/react";
import { catalog } from "./grain.gen";

const { useApiDeclaration, useApiLookup } = createApiHooks(catalog);

export function Signature() {
  const book = useApiDeclaration("@example/catalog", "findBook", { overload: 2 });
  return <pre>{book?.signature.text}</pre>;
}
```

The generated catalog checks package names, export paths, overloads, kinds and entry points. Use `"Book.title"` or `["Book", "title"]` for members. For multiple versions of a package, use an exact coordinate. Use `createApiHooks(catalog, client)` to bind a specific client. The local variant from `@graindoc/react/model` takes a crawler as the first argument to its hooks.

Typed preloads work with the [same catalog](../client/README.md#typed-catalogs).

```ts
import { bindCatalog } from "@graindoc/client";
import { createGrainServerClient } from "@graindoc/client/server";
import { loadApiQuery } from "@graindoc/react/stream";
import { catalog } from "./grain.gen";

const api = bindCatalog(createGrainServerClient("https://example.org/api"), catalog);
const query = loadApiQuery(api, {
  package: "@example/catalog", path: "findBook", declaration: { overload: 2 },
});
```

The client still fetches the actual declarations. Use the original hooks for paths supplied dynamically by users. Regenerate the catalog when the dataset changes.

## Connect to a Graindoc server

With React 19, import from `@graindoc/react` and pass the URL where the server serves its artifacts. The hooks discover fragments and suspend while fetching the data required by the current view.

```tsx
"use client";

import { Suspense } from "react";
import { GrainProvider, useApiNavigation, useApiSymbol } from "@graindoc/react";
import type { PackageId } from "@graindoc/react";

function Declaration({ id, target }: { id: PackageId; target: string }) {
  const view = useApiSymbol(id, target);
  return view && <pre>{view.signature.text}</pre>;
}

function PackageView({ id }: { id: PackageId }) {
  const navigation = useApiNavigation(id);
  const first = navigation.children.find(entry => entry.symbol)?.symbol;
  return (
    <section>
      <h1>{navigation.package?.id.name}</h1>
      <Suspense fallback={<div className="declaration-skeleton" role="status" aria-label="Loading declaration" />}>
        {first && <Declaration id={id} target={first.id} />}
      </Suspense>
    </section>
  );
}

export function ApiDocs({ id }: { id: PackageId }) {
  return (
    <GrainProvider
      baseUrl="https://docs.example.com/grain"
      fallback={<p role="status">Loading package…</p>}
    >
      <PackageView id={id} />
    </GrainProvider>
  );
}
```

If a route loader creates the client, pass it once with `<GrainProvider client={client}>`. Descendants can call `useGrainClient()` for imperative operations like refreshing the cache. See the [Vite and Hono tutorial](https://handbook.graindoc.dev/react-reader#share-the-client-once). Use `useApiPackages` for the package list and `useApiReference` to open a referenced declaration. See the [hosting guide](../../docs/hosting.md) for a compatible backend. Use an absolute base URL when server rendering, and keep the client instance stable across renders.

## Open a page index

`useApiRoute(packageId, ["Client"])` suspends on the client's page index and returns `{ package, scoped }`. Use this for a known public declaration path. The package view exposes `lookup`, `members`, `symbol`, and type/signature resolution. A scoped view contains the declaration family and its reference targets. Use `useApiOverview(packageId)` for a compact root sidebar, and `useApiNavigation` for the complete nested table of contents.

Preload it on the server with `await client.openRoute(packageId, path)`, then hydrate the browser client with `client.dehydrate()`. Both sides share the standard fragment protocol and fallback behavior. See [page indexes](../../docs/fragments.md#page-indexes).

## Preload a route and define component views

Start loading before the component renders. Pass the opaque symbol reference to components, and declare which fields each component reads alongside its implementation. Navigation and views suspend independently and share the client’s declaration cache. [Fate view composition](https://fate.technology/guide/why-fate) · [Relay render-as-you-fetch](https://relay.dev/docs/guided-tour/rendering/queries/)

```tsx
"use client";

import { defineApiView, useApiView, usePreloadedApiQuery } from "@graindoc/react";
import type { ApiSymbolReference, PreloadedApiQuery } from "@graindoc/react";
import { loadApiQuery } from "@graindoc/react/preload";
import type { GrainClient } from "@graindoc/client";

export function prepareRoute(client: GrainClient, packageId: string, symbolId: string) {
  return loadApiQuery(client, { package: packageId, symbol: symbolId });
}

const summaryView = defineApiView(view => view.symbol.documentation.summary);

function Summary({ reference }: { reference?: ApiSymbolReference }) {
  return <p>{useApiView(summaryView, reference)}</p>;
}

export function ApiPage({ query }: { query: PreloadedApiQuery }) {
  const { navigation, symbol } = usePreloadedApiQuery(query);
  return <><h1>{navigation.package?.id.name}</h1><Summary reference={symbol} /></>;
}
```

Call `prepareRoute` from a route loader or navigation event and render `ApiPage` inside Suspense. For a server-to-browser handoff, send the client’s dehydrated artifacts and recreate the query in the browser.

## Stream a custom declaration page

In React 19, start the query in a route loader or a Server Component. `ApiStream` renders your navigation and declaration in separate Suspense boundaries. The renderer starts alongside the artifact requests, so the sidebar can appear while syntax highlighting initializes.

```tsx
import { createGrainServerClient } from "@graindoc/client/server";
import { ApiStream, createApiRenderer, loadApiQuery } from "@graindoc/react/stream";
import "@graindoc/react/stream.css";

// Share only request-independent setup, such as your site's highlighter.
const renderer = createApiRenderer(async () => {
  const { highlight } = await import("./highlight");
  return highlight; // (source: string) => ReactNode
});

export function Reference({ packageId, overload }: { packageId: string; overload: number }) {
  const client = createGrainServerClient("https://docs.example.com/grain");
  const query = loadApiQuery(client, {
    package: packageId, path: ["findBook"], declaration: { overload }, renderer,
  });
  return (
    <main>
      <ApiStream
        query={query}
        navigation={nav => <header>{nav.package?.id.name}</header>}
        navigationFallback={<header>Loading package…</header>}
        fallback={<p role="status">Loading declaration…</p>}
        transition
      >
        {(view, highlight) =>
          view ? <pre>{highlight(view.signature.text)}</pre> : <p>Declaration unavailable</p>
        }
      </ApiStream>
    </main>
  );
}
```

Set `declaration: true` for a unique path or supply `{ kind, overload }` to narrow it. Put `entryPoint` and `minimumRelease` alongside `path` so navigation and the body use the same filters. Path queries use a scoped route index when available. A path alone loads navigation. An explicit `symbol` ID selects a body directly.

Keep the query stable across retries. In a browser, create it in a navigation handler or route loader. Keep queries and render callbacks on the same side of a server/client boundary. The renderer is optional. Use `renderer.preload()` to start setup earlier and `renderer.load()` to await the same promise. A failed setup reaches the error boundary when rendered. A new query can retry it. Create separate renderers for different configurations and keep request-specific data out of shared setup.

For a custom data loader, wrap its suspending content in `<ApiBoundary transition fallback={...}>` from the same entry point. On React 19.3 and browsers supporting view transitions, `transition` opts into the stylesheet's short fade between the fallback and content. Use a single element around each slot's content for predictable snapshots. The stylesheet respects reduced motion. Supply a CSS transition class as a string for custom styling, or omit the prop for ordinary Suspense. Browser root transitions are controlled by the host site.

## Server rendering

In the server component, use `createGrainServerClient` from `@graindoc/client/server`. Await `grain.symbol(id, target)` to preload the declaration and its navigation data, then pass `grain.dehydrate()` as the `initialState` prop. The browser can render the same view from that data and load more declarations as the reader navigates. [Server client setup](../client/README.md#server-rendering)

```tsx
"use client";

import { GrainProvider, useApiSymbol } from "@graindoc/react";
import type { GrainClientState } from "@graindoc/client";
import type { PackageId } from "@graindoc/react";

interface ReferenceProps {
  baseUrl: string;
  initialState: GrainClientState;
  id: PackageId;
  target: string;
}

export function Reference({ baseUrl, initialState, id, target }: ReferenceProps) {
  return (
    <GrainProvider
      baseUrl={baseUrl}
      initialState={initialState}
      fallback={<p role="status">Loading declaration…</p>}
    >
      <Signature id={id} target={target} />
    </GrainProvider>
  );
}

function Signature({ id, target }: Pick<ReferenceProps, "id" | "target">) {
  const view = useApiSymbol(id, target);
  return view && <pre>{view.signature.text}</pre>;
}
```

## Models already in memory

Import from `@graindoc/react/model` when you already have a Graindoc model in memory. These hooks support React 18 and 19 and work with models from any Graindoc extractor. For a detailed result, call `useApiLookup(crawler, packageId, path)`. It returns the same statuses as the hosted hook. Each ambiguous match is a local export with a full symbol.

```tsx
"use client";

import { useApiDeclaration, useGrain } from "@graindoc/react/model";
import type { HrefFor } from "@graindoc/react/model";
import type { ApiModel } from "@graindoc/model";

const hrefFor: HrefFor = (_, symbol) => symbol && `/api/${encodeURIComponent(symbol.id)}`;

export function SignaturePage({ model, packageId }: { model: ApiModel; packageId: string }) {
  const crawler = useGrain(model);
  const view = useApiDeclaration(crawler, packageId, ["createClient"], { hrefFor });
  if (!view) return null;

  return (
    <pre><code>{view.signature.excerpt.parts.map((part, index) => {
      const [target] = part.targets;
      return part.targets.length === 1 && target.href
        ? <a key={index} href={target.href}>{part.text}</a>
        : <span key={index}>{part.text}</span>;
    })}</code></pre>
  );
}
```

- Share the crawler returned by `useGrain` across views. Give the hook the same model object until the data changes.
- Use `useApiNavigation` with `entryPoint: { path: "./http-only" }` to browse a subpath. Add `conditions` to select a particular variant. The `matches` array preserves overloads and competing variants.
- `useApiSymbol` includes the declaration, aliases, signature, documentation tree, inherited members, typed events, and relations. The `useApiSignature`, `useApiType`, and `useApiDocumentation` hooks can be used independently.
- For documentation, render the `content` tree with your own node components. Use `documentation.markdown` if a producer only supplies Markdown. Treat raw HTML nodes as text unless your renderer sanitizes them.
- For a reference with a URL, the hooks use that URL when your route callback supplies no usable destination. Unresolved and ambiguous references remain in the result, so a renderer can show plain text or offer a choice of targets.
- Use `@graindoc/crawler` directly for route generation and model traversal outside React, including in React Server Components.

## Stored selections

Use `QueryProvider` and `useQuery` from `@graindoc/react/query` with a request-scoped `createSession` from `@graindoc/client/session`. The hook suspends on the first read, shares an in-flight loader promise and throws failures to the nearest error boundary. Call `session.clear()` before retrying failed reads or use a new session. See the [complete example](../../apps/docs/content/docs/local-database.mdx).
