# @graindoc/server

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
