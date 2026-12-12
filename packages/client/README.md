# @graindocs/client

Open a hosted Grain model with its base URL. The client discovers fragments automatically and loads symbol chunks only when you open a declaration. It can also read a server's single `model.json`.

```js
import { createGrainClient } from "@graindocs/client";

const grain = createGrainClient("https://docs.example.com/grain");
const [id] = await grain.packages();
if (id) {
  const pkg = await grain.openPackage(id);
  const first = pkg?.children().find(entry => entry.symbol)?.symbol;
  if (first) console.log(await grain.symbol(id, first.id));
}
```

Use `grain.resolve(packageId, reference)` to follow declaration references. A client shares requests within a snapshot. Call `grain.refresh()` before making new requests to pick up a newer manifest or retry a load. Browser-only clients can use relative base URLs. Use an absolute URL in server-side code, including server-rendered React.

Use `grain.resolveSummaries(packageId, reference)` to find a re-export's owning package and declaration summaries, including overloads. It can build cross-package navigation from the package indexes. Use `grain.symbol(match.package, match.symbol.id)` when opening the declaration itself.

## Server rendering

Create one `createGrainServerClient` per request and share it across the render. It accepts a Grain request handler for in-process access or an absolute URL for a separate server. Both forms accept per-request `headers` and an abort `signal`; the URL form also accepts a custom `fetch`.

```ts
import { createGrainServerClient } from "@graindocs/client/server";
import type { PackageId, SymbolId } from "@graindocs/model";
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
