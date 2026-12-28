# @graindoc/server

## 1.0.1

- Apply the same npm archive checks to browser and server extraction. Skip nested dependencies and invalid paths, keep optional source reads bounded, and reject malformed integrity strings.

## 1.0.0

- Load declaration articles, linked targets and member previews through AQL. Server loaders can call `npmPackage(spec).getArticle(path)` or use `packageReader(db, spec)` from `@graindoc/client/helpers`. Use `packageView(index)` for local navigation. Browser imports, retries and worker shutdown are managed by `createNpmWorker`. Use `session.retry(query)` to retry a failed selection.
  
  This removes fragment generation and parsing, chunk readers, native fragment indexes, reference packs and incremental manifest publishing. Replace `outputs.fragments` with `outputs.model` pointing at a JSON file. Pass that file to inspect and typegen. Regenerate saved databases from the model and replace pack plugins with a database import. For static hosting serve `model.json` and republish the full model using the matching client and server. Replace route, overview and prefetch helpers with `openPackage`, `openDeclaration` or the corresponding React hooks. The API model format stays at version 1.
- Update @graindoc/client to 1.0.0.
- Update @graindoc/crawler to 2.0.0.
- Update @graindoc/model to 1.0.0.

## 0.4.2

- Update @graindoc/client to 0.7.1.
- Update @graindoc/crawler to 1.3.1.
- Update @graindoc/model to 0.3.0.

## 0.4.1

- Update @graindoc/client to 0.7.0.

## 0.4.0

- Select a minimum release per AQL query while keeping public defaults and excluding hidden or inaccessible declarations. Query across saved entries, project binding IDs and export releases, or load bounded collections of complete model symbols. The registry SQLite reader accepts the same selections and preserves conditional entry points.
- Update @graindoc/client to 0.6.0.

## 0.3.0

- Open a catalog as an AQL database with `openDatabase` and re-export the SQLite-backed `PackageDatabase` Worker class. The server package now includes the npm build plugin and precompiled extractor, so applications can host packages without installing React, Rust or the reference UI.

## 0.2.1

- Publish the Graindoc SDK, framework adapters and CLI under `@graindoc`. Replace `@graindocs/` in dependencies and imports with `@graindoc/` and refresh your lockfile. Older releases remain available under the previous scope.
- Update @graindoc/model to 0.2.1.

## 0.2.0

- Add `createTanStackStartHandlers` at `@graindocs/server/tanstack-start` to serve Grain artifacts through GET and HEAD routes.

## 0.1.1

- Reduce filesystem scheduling overhead in the Rust artifact server and bound queued file data in the Node directory source when clients read slowly.
- Update @graindocs/model to 0.2.0.

## 0.1.0

- Initial public release of Grain, a toolkit for extracting, linking, and serving API documentation across Rust, TypeScript, and Python.
