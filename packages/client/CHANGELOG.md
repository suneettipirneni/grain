# @graindoc/client

## 1.0.0

- Load declaration articles, linked targets and member previews through AQL. Server loaders can call `npmPackage(spec).getArticle(path)` or use `packageReader(db, spec)` from `@graindoc/client/helpers`. Use `packageView(index)` for local navigation. Browser imports, retries and worker shutdown are managed by `createNpmWorker`. Use `session.retry(query)` to retry a failed selection.
  
  This removes fragment generation and parsing, chunk readers, native fragment indexes, reference packs and incremental manifest publishing. Replace `outputs.fragments` with `outputs.model` pointing at a JSON file. Pass that file to inspect and typegen. Regenerate saved databases from the model and replace pack plugins with a database import. For static hosting serve `model.json` and republish the full model using the matching client and server. Replace route, overview and prefetch helpers with `openPackage`, `openDeclaration` or the corresponding React hooks. The API model format stays at version 1.
- Update @graindoc/crawler to 2.0.0.
- Update @graindoc/model to 1.0.0.

## 0.7.1

- Update @graindoc/crawler to 1.3.1.
- Update @graindoc/model to 0.3.0.

## 0.7.0

- Add packageReader in @graindoc/client/helpers for metadata, navigation, export candidates, ordered declaration reads, lexical owners, children and linked signature targets. Reuse the same AQL reader and projections across local and hosted storage. Correct NodeNext type resolution for the hosted reader.

## 0.6.0

- Select a minimum release per AQL query while keeping public defaults and excluding hidden or inaccessible declarations. Query across saved entries, project binding IDs and export releases, or load bounded collections of complete model symbols. The registry SQLite reader accepts the same selections and preserves conditional entry points.

## 0.5.0

- Find stored declarations by exact name and select nested children, including through export and ID queries. Select signature references alongside text. Each selected level reads all owners together, with the same public visibility, entry and snapshot rules as direct reads.

## 0.4.0

- Select public declarations by ordered IDs or immediate owner IDs in SQLite and browser snapshots. Resolve public export paths for a set of declaration IDs, and select linked signatures, source locations, and declaration summaries without loading the navigation document. Browser readers open earlier files unchanged and add indexes on the next successful write.

## 0.3.0

- Extract npm declarations explicitly into the portable API model. Save models in SQLite from Node or a browser worker and query stored releases using typed nested selections. Pin releases in named snapshots, validate guide references with grain-check, and reuse server selections with a request-scoped React Suspense session. Existing database and reader entry points remain available.

## 0.2.2

- Update @graindoc/crawler to 1.0.0.

## 0.2.1

- Publish the Graindoc SDK, framework adapters and CLI under `@graindoc`. Replace `@graindocs/` in dependencies and imports with `@graindoc/` and refresh your lockfile. Older releases remain available under the previous scope.
- Update @graindoc/crawler to 0.3.1.
- Update @graindoc/model to 0.2.1.

## 0.2.0

- Generate an opt-in TypeScript catalog with `grain typegen` or `outputs.types`. Bind it to browser and server clients with `bindCatalog` and to hosted or local React readers with `createApiHooks`. The editor can suggest package names and public symbol paths, check declaration selectors and type streamed queries. Use `grain typegen --check` to detect stale catalogs in CI.
- Open a declaration by public path with `client.openDeclaration` or `useApiDeclaration`. Narrow ambiguous results by overload, kind or entry point. Hosted hooks now use the nearest provider when the client is omitted. A URL-based provider manages Suspense, hydration and optional retry UI. Refreshing a client updates mounted readers. Existing explicit-client calls continue to work.
  
  Use `client.lookupDeclaration` or `useApiLookup` to distinguish a missing package, a missing export and multiple candidates. Preload a public path with `loadApiQuery(client, { package, path, declaration: true })` for independent navigation and declaration streaming. Factory clients expose the new methods through `HostedGrainClient`. Custom clients can keep implementing `GrainClient`.

## 0.1.2

- Update @graindocs/crawler to 0.3.0.

## 0.1.1

- Update @graindocs/crawler to 0.2.0.
- Update @graindocs/model to 0.2.0.

## 0.1.0

- Initial public release of Grain, a toolkit for extracting, linking, and serving API documentation across Rust, TypeScript, and Python.
