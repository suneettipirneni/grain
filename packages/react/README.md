# @graindocs/react

If you have a JSON file in your app, start with [the local model hooks](#models-already-in-memory). For data loaded from a URL, start with one shared client.

## Share a client in React 19

Create the client once in a browser entry point. Set the URL to the directory containing `manifest.json`. Put `GrainProvider` above the components that use the client.

```tsx
import { Suspense } from "react";
import {
  GrainProvider, createGrainClient, useApiPackages, useGrainClient,
} from "@graindocs/react";

const client = createGrainClient("/api");

function PackageList() {
  const client = useGrainClient();
  const packages = useApiPackages(client);
  return <ul>{packages.map(pkg => (
    <li key={pkg.ecosystem + ":" + pkg.name + "@" + pkg.version}>
      {pkg.name} {pkg.version}
    </li>
  ))}</ul>;
}

export function Reader() {
  return (
    <GrainProvider client={client}>
      <Suspense fallback={<p>Loading packages…</p>}>
        <PackageList />
      </Suspense>
    </GrainProvider>
  );
}
```

A second component calling `useGrainClient()` under the same provider receives the identical client and shares its cached reads. A nested provider can supply a different client for a subtree. The hook throws outside a provider. The provider leaves creation and refresh to the caller. For server rendering, use a client scoped to the request and an absolute URL or local handler.

## Connect to a Grain server

With React 19, import from `@graindocs/react` and pass the URL where the server serves its artifacts. The hooks discover fragments and suspend while fetching the data required by the current view.

```tsx
"use client";

import { Suspense } from "react";
import { createGrainClient, useApiNavigation, useApiSymbol } from "@graindocs/react";
import type { PackageId } from "@graindocs/model";

const client = createGrainClient("https://docs.example.com/grain");

function Declaration({ id, target }: { id: PackageId; target: string }) {
  const view = useApiSymbol(client, id, target);
  return view && <pre>{view.signature.signature.text}</pre>;
}

function PackageView({ id }: { id: PackageId }) {
  const navigation = useApiNavigation(client, id);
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
    <Suspense fallback={<div className="package-skeleton" role="status" aria-label="Loading package" />}>
      <PackageView id={id} />
    </Suspense>
  );
}
```

Style the example skeletons to match your layout. Use `useApiPackages` for the package list and `useApiReference` to open a referenced declaration. See the [hosting guide](../../docs/hosting.md) for a compatible backend. Use an absolute base URL when server rendering, and keep the client instance stable across renders.

## Open a page index

`useApiRoute(client, packageId, ["Client"])` suspends on the client's page index and returns `{ package, scoped }`. Use this for a known public declaration path. The package view exposes `lookup`, `members`, `symbol`, and type/signature resolution. A scoped view contains the declaration family and its reference targets. Use `useApiOverview(client, packageId)` for a compact root sidebar, and `useApiNavigation` for the complete nested table of contents.

Preload it on the server with `await client.openRoute(packageId, path)`, then hydrate the browser client with `client.dehydrate()`. Both sides share the standard fragment protocol and fallback behavior. See [page indexes](../../docs/fragments.md#page-indexes).

## Preload a route and define component views

Start loading before the component renders. Pass the opaque symbol reference to components, and declare which fields each component reads alongside its implementation. Navigation and views suspend independently and share the client’s declaration cache. [Fate view composition](https://fate.technology/guide/why-fate) · [Relay render-as-you-fetch](https://relay.dev/docs/guided-tour/rendering/queries/)

```tsx
"use client";

import { defineApiView, useApiView, usePreloadedApiQuery } from "@graindocs/react";
import type { ApiSymbolReference, PreloadedApiQuery } from "@graindocs/react";
import { loadApiQuery } from "@graindocs/react/preload";
import type { GrainClient } from "@graindocs/client";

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
import { createGrainServerClient } from "@graindocs/client/server";
import { ApiStream, createApiRenderer, loadApiQuery } from "@graindocs/react/stream";
import "@graindocs/react/stream.css";

// Share only request-independent setup, such as your site's highlighter.
const renderer = createApiRenderer(async () => {
  const { highlight } = await import("./highlight");
  return highlight; // (source: string) => ReactNode
});

export function Reference({ packageId, symbolId }: { packageId: string; symbolId: string }) {
  const client = createGrainServerClient("https://docs.example.com/grain");
  const query = loadApiQuery(client, { package: packageId, symbol: symbolId, renderer });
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
          view ? <pre>{highlight(view.signature.signature.text)}</pre> : <p>Declaration unavailable</p>
        }
      </ApiStream>
    </main>
  );
}
```

Keep the query stable across retries. In a browser, create it in a navigation handler or route loader. Keep queries and render callbacks on the same side of a server/client boundary. The renderer is optional. Use `renderer.preload()` to start setup earlier and `renderer.load()` to await the same promise. A failed setup reaches the error boundary when rendered. A new query can retry it. Create separate renderers for different configurations and keep request-specific data out of shared setup.

For a custom data loader, wrap its suspending content in `<ApiBoundary transition fallback={...}>` from the same entry point. On React 19.3 and browsers supporting view transitions, `transition` opts into the stylesheet's short fade between the fallback and content. Use a single element around each slot's content for predictable snapshots. The stylesheet respects reduced motion. Supply a CSS transition class as a string for custom styling, or omit the prop for ordinary Suspense. Browser root transitions are controlled by the host site.

## Server rendering

In the server component, use `createGrainServerClient` from `@graindocs/client/server`. Await `grain.symbol(id, target)` to preload the declaration and its navigation data, then pass `grain.dehydrate()` as the `initialState` prop. The browser can render the same view from that data and load more declarations as the reader navigates. [Server client setup](../client/README.md#server-rendering)

```tsx
"use client";

import { Suspense, useMemo } from "react";
import { createGrainClient, useApiSymbol, type GrainClient } from "@graindocs/react";
import type { GrainClientState } from "@graindocs/client";
import type { PackageId } from "@graindocs/model";

interface ReferenceProps {
  baseUrl: string;
  initialState: GrainClientState;
  id: PackageId;
  target: string;
}

export function Reference({ baseUrl, initialState, id, target }: ReferenceProps) {
  const client = useMemo(() => createGrainClient(baseUrl, { initialState }), [baseUrl, initialState]);
  return (
    <Suspense fallback={<div className="declaration-skeleton" role="status" aria-label="Loading declaration" />}>
      <Signature client={client} id={id} target={target} />
    </Suspense>
  );
}

function Signature({ client, id, target }: Pick<ReferenceProps, "id" | "target"> & { client: GrainClient }) {
  const view = useApiSymbol(client, id, target);
  return view && <pre>{view.signature.signature.text}</pre>;
}
```

## Models already in memory

Import from `@graindocs/react/model` when you already have a Grain model in memory. These hooks support React 18 and 19 and work with models from any Grain extractor.

```tsx
"use client";

import { useApiNavigation, useApiSymbol, useGrain } from "@graindocs/react/model";
import type { HrefFor } from "@graindocs/react/model";
import type { ApiModel } from "@graindocs/model";

const hrefFor: HrefFor = (_, symbol) => symbol && `/api/${encodeURIComponent(symbol.id)}`;

export function SignaturePage({ model, packageId }: { model: ApiModel; packageId: string }) {
  const crawler = useGrain(model);
  const { matches } = useApiNavigation(crawler, packageId, { path: ["createClient"] });
  const view = useApiSymbol(crawler, matches[0]?.symbol?.id, hrefFor);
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
- Use `@graindocs/crawler` directly for route generation and model traversal outside React, including in React Server Components.
