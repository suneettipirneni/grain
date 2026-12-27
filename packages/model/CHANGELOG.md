# @graindoc/model

## 1.0.0

- Load declaration articles, linked targets and member previews through AQL. Server loaders can call `npmPackage(spec).getArticle(path)` or use `packageReader(db, spec)` from `@graindoc/client/helpers`. Use `packageView(index)` for local navigation. Browser imports, retries and worker shutdown are managed by `createNpmWorker`. Use `session.retry(query)` to retry a failed selection.
  
  This removes fragment generation and parsing, chunk readers, native fragment indexes, reference packs and incremental manifest publishing. Replace `outputs.fragments` with `outputs.model` pointing at a JSON file. Pass that file to inspect and typegen. Regenerate saved databases from the model and replace pack plugins with a database import. For static hosting serve `model.json` and republish the full model using the matching client and server. Replace route, overview and prefetch helpers with `openPackage`, `openDeclaration` or the corresponding React hooks. The API model format stays at version 1.

## 0.3.0

- Parse and traverse documentation selectors with `Reference` from `@graindoc/model/reference`. Safely append literal member names, inspect package and leaf selectors, and convert back to portable references without resolving a package.

## 0.2.1

- Publish the Graindoc SDK, framework adapters and CLI under `@graindoc`. Replace `@graindocs/` in dependencies and imports with `@graindoc/` and refresh your lockfile. Older releases remain available under the previous scope.

## 0.2.0

- Add `grain registry --format registry-cache` and `write_registry_cache` for local registry servers. Decode compact entry-point tables, look up members with `membersOf`, and optionally read private caches through the Rust addon using `@graindocs/crawler/native`. The CLI also supports `--public-tarball` for eligible pinned npm releases.

## 0.1.0

- Initial public release of Grain, a toolkit for extracting, linking, and serving API documentation across Rust, TypeScript, and Python.
