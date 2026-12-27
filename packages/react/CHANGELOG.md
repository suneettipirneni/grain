# @graindoc/react

## 1.0.0

- Load declaration articles, linked targets and member previews through AQL. Server loaders can call `npmPackage(spec).getArticle(path)` or use `packageReader(db, spec)` from `@graindoc/client/helpers`. Use `packageView(index)` for local navigation. Browser imports, retries and worker shutdown are managed by `createNpmWorker`. Use `session.retry(query)` to retry a failed selection.
  
  This removes fragment generation and parsing, chunk readers, native fragment indexes, reference packs and incremental manifest publishing. Replace `outputs.fragments` with `outputs.model` pointing at a JSON file. Pass that file to inspect and typegen. Regenerate saved databases from the model and replace pack plugins with a database import. For static hosting serve `model.json` and republish the full model using the matching client and server. Replace route, overview and prefetch helpers with `openPackage`, `openDeclaration` or the corresponding React hooks. The API model format stays at version 1.
- Update @graindoc/crawler to 2.0.0.
- Update @graindoc/model to 1.0.0.
- Update @graindoc/client to 1.0.0.

## 0.5.5

- Update @graindoc/crawler to 1.3.1.
- Update @graindoc/model to 0.3.0.
- Update @graindoc/client to 0.7.1.

## 0.5.4

- Update @graindoc/client to 0.7.0.

## 0.5.3

- Update @graindoc/client to 0.6.0.

## 0.5.2

- Update @graindoc/client to 0.5.0.

## 0.5.1

- Update @graindoc/client to 0.4.0.

## 0.5.0

- Extract npm declarations explicitly into the portable API model. Save models in SQLite from Node or a browser worker and query stored releases using typed nested selections. Pin releases in named snapshots, validate guide references with grain-check, and reuse server selections with a request-scoped React Suspense session. Existing database and reader entry points remain available.
- Update @graindoc/client to 0.3.0.

## 0.4.2

- Update @graindoc/crawler to 1.0.0.
- Update @graindoc/client to 0.2.2.

## 0.4.1

- Publish the Graindoc SDK, framework adapters and CLI under `@graindoc`. Replace `@graindocs/` in dependencies and imports with `@graindoc/` and refresh your lockfile. Older releases remain available under the previous scope.
- Update @graindoc/crawler to 0.3.1.
- Update @graindoc/model to 0.2.1.
- Update @graindoc/client to 0.2.1.

## 0.4.0

- Generate an opt-in TypeScript catalog with `grain typegen` or `outputs.types`. Bind it to browser and server clients with `bindCatalog` and to hosted or local React readers with `createApiHooks`. The editor can suggest package names and public symbol paths, check declaration selectors and type streamed queries. Use `grain typegen --check` to detect stale catalogs in CI.
- Open a declaration by public path with `client.openDeclaration` or `useApiDeclaration`. Narrow ambiguous results by overload, kind or entry point. Hosted hooks now use the nearest provider when the client is omitted. A URL-based provider manages Suspense, hydration and optional retry UI. Refreshing a client updates mounted readers. Existing explicit-client calls continue to work.
  
  Use `client.lookupDeclaration` or `useApiLookup` to distinguish a missing package, a missing export and multiple candidates. Preload a public path with `loadApiQuery(client, { package, path, declaration: true })` for independent navigation and declaration streaming. Factory clients expose the new methods through `HostedGrainClient`. Custom clients can keep implementing `GrainClient`.
- Update @graindocs/client to 0.2.0.

## 0.3.0

- Share a client and its cached requests across React components with `GrainProvider` and `useGrainClient()`. Nested providers can select a different client for part of the page. Existing hooks continue to accept an explicit client.

## 0.2.1

- Update @graindocs/crawler to 0.3.0.
- Update @graindocs/client to 0.1.2.

## 0.2.0

- Stream navigation and declarations independently with `ApiStream`. Start a custom renderer alongside artifact requests with `createApiRenderer`, and opt into loading transitions with `ApiBoundary` or `ApiStream` and the optional `@graindocs/react/stream.css` stylesheet.
- Update @graindocs/crawler to 0.2.0.
- Update @graindocs/model to 0.2.0.
- Update @graindocs/client to 0.1.1.

## 0.1.0

- Initial public release of Grain, a toolkit for extracting, linking, and serving API documentation across Rust, TypeScript, and Python.
