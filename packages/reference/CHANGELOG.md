# @graindoc/reference

## 4.0.0

- Apply the same npm archive checks to browser and server extraction. Skip nested dependencies and invalid paths, keep optional source reads bounded, and reject malformed integrity strings.
- Use one declaration reader for SDK navigation and React rendering. Replace `@graindoc/reference/release` and its `fromRows`, `bindDeclarations` and `stableReference` helpers with `packageView(index, { getDeclaration })` from `@graindoc/reference/server`. Supply the index from `reader.getPackageIndex()` and use `reader.getDeclaration(id)` for reads. The shared reader caches each declaration promise. Hosts that need cross-ID batching can batch their own reads.
  
  When using `client/npm/release`, branch on `page.status` before reading `release` and `details` on success (`ready`) or `message` on failure (`failed`). Pass a loaded release and details to `provideRelease`. The explorer now offers explicit pagination and retry.

## 3.0.0

- Load declaration articles, linked targets and member previews through AQL. Server loaders can call `npmPackage(spec).getArticle(path)` or use `packageReader(db, spec)` from `@graindoc/client/helpers`. Use `packageView(index)` for local navigation. Browser imports, retries and worker shutdown are managed by `createNpmWorker`. Use `session.retry(query)` to retry a failed selection.
  
  This removes fragment generation and parsing, chunk readers, native fragment indexes, reference packs and incremental manifest publishing. Replace `outputs.fragments` with `outputs.model` pointing at a JSON file. Pass that file to inspect and typegen. Regenerate saved databases from the model and replace pack plugins with a database import. For static hosting serve `model.json` and republish the full model using the matching client and server. Replace route, overview and prefetch helpers with `openPackage`, `openDeclaration` or the corresponding React hooks. The API model format stays at version 1.
- Update @graindoc/client to 1.0.0.
- Update @graindoc/npm to 1.0.0.
- Update @graindoc/crawler to 2.0.0.
- Update @graindoc/model to 1.0.0.
- Update @graindoc/react to 1.0.0.

## 2.2.2

- Update @graindoc/client to 0.7.1.
- Update @graindoc/crawler to 1.3.1.
- Update @graindoc/model to 0.3.0.
- Update @graindoc/react to 0.5.5.

## 2.2.1

- Update @graindoc/client to 0.7.0.
- Update @graindoc/react to 0.5.4.

## 2.2.0

- Select a minimum release per AQL query while keeping public defaults and excluding hidden or inaccessible declarations. Query across saved entries, project binding IDs and export releases, or load bounded collections of complete model symbols. The registry SQLite reader accepts the same selections and preserves conditional entry points.
- Update @graindoc/client to 0.6.0.
- Update @graindoc/react to 0.5.3.

## 2.1.1

- Update @graindoc/react to 0.5.0.

## 2.1.0

- Query hosted SQLite releases through AQL. Render from package, export and declaration rows, filter text columns with `inArray`, and reuse the selected declaration when rendering a reference page. Existing SQLite release data is indexed on first access.
- Update @graindoc/crawler to 1.3.0.

## 2.0.1

- Read member and ancestor declarations through AQL. Keep the article visible while the inheritance tree loads.
- Update @graindoc/crawler to 1.2.0.

## 2.0.0

- Remove the TanStack Start adapter and router peer dependency. Define loaders, navigation and headers in your app. Import createReferenceCatalog and validateReferenceHref from @graindoc/reference/catalog and pass your link component to DocsProvider.
- Update @graindoc/crawler to 1.1.0.

## 1.0.0

- Keep the selected declaration visible during navigation when AQL returns a fresh row for a previously prepared symbol.
- Publish the precompiled TanStack reference components, styles and WASI extractor. Consumers can install the package without building Rust or transpiling Grain TypeScript.
- Use Grain AQL (API Query Language) to declare reusable symbol queries with membersOf, where, orderBy, limit and select, then run them against local or remote package views. Open in-memory packs synchronously with lazy decoding by default or eager decoding for bulk reads.
  
  Replace node.load() with node.declaration on full models and in-memory indexes, or await view.symbol(node.id) for remote fragments. The reference server entry requires node:zlib.
- Build pinned npm references with the packaged WASM extractor and Vite plugin. Use the Cloudflare adapter to serve static versions, cache runtime packs in R2 and revalidate rendered HTML at the edge.
- Expose route headers and pinned overview helpers for TanStack Start. Enable CDN caching through public route headers and retire the custom HTML store. Use the default server entry, serveOverview on the package route, and referenceHeaders for shared pages.
  
  Expose class traversal, member rows and signature layout independently of the site.
- Add a TanStack Start adapter for reference routes, streaming, browser hydration and version switching. Share package selection with the Cloudflare adapter and expose the active release to custom search controls.
- Open an indexed package with a chunk reader, or use openReference and view.resolve to read a pack from a server loader. Share the React primitives across SSR hosts without installing TanStack Router. Links use anchors by default and accept a host link or a local render prop. Existing Start sites should wrap their shell with docs.Navigation to retain client routing.
  
  Use adapter.open to query a request-local package view in server functions. Return a description with the loader data to include it in the rendered page head.
- Update @graindoc/crawler to 1.0.0.
- Update @graindoc/react to 0.4.2.
