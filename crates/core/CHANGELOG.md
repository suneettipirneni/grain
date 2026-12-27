# grain-core

## 1.0.0

- Load declaration articles, linked targets and member previews through AQL. Server loaders can call `npmPackage(spec).getArticle(path)` or use `packageReader(db, spec)` from `@graindoc/client/helpers`. Use `packageView(index)` for local navigation. Browser imports, retries and worker shutdown are managed by `createNpmWorker`. Use `session.retry(query)` to retry a failed selection.
  
  This removes fragment generation and parsing, chunk readers, native fragment indexes, reference packs and incremental manifest publishing. Replace `outputs.fragments` with `outputs.model` pointing at a JSON file. Pass that file to inspect and typegen. Regenerate saved databases from the model and replace pack plugins with a database import. For static hosting serve `model.json` and republish the full model using the matching client and server. Replace route, overview and prefetch helpers with `openPackage`, `openDeclaration` or the corresponding React hooks. The API model format stays at version 1.

## 0.3.0

- Expand and simplify linked TypeScript declarations on demand in browser workers using typeView. Share the bounded traversal of linked symbols with the native TypeScript view without modifying the stored declaration.

## 0.2.2

- Resolve signature source paths in WASI archives without requiring symlink support.

## 0.2.1

- Speed up linking, trimming and fragment publication for large packages. Add optional in-process TypeScript extraction with the tsrs Cargo feature and a built-in JSDoc parser. Update the registry compiler to TypeScript 7.1.2 and refresh the Fumadocs UI dependency.
- Update grain-model to 0.1.1.

## 0.2.0

- Add `grain registry --format registry-cache` and `write_registry_cache` for local registry servers. Decode compact entry-point tables, look up members with `membersOf`, and optionally read private caches through the Rust addon using `@graindocs/crawler/native`. The CLI also supports `--public-tarball` for eligible pinned npm releases.
- Reduce repeated work during TypeScript declaration extraction, linking and fragment generation for large packages with many exported types.
  
  Skip redundant empty ambient interface fallbacks when the TypeScript standard library already supplies their definitions. Assemble inherited property signatures in Rust and reuse common type data within each owner.
  
  Batch module exports and declaration lookups across entry points for packages with many subpaths.

## 0.1.0

- Initial public release of Grain, a toolkit for extracting, linking, and serving API documentation across Rust, TypeScript, and Python.
