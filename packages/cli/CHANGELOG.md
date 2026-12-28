# @graindoc/cli

## 2.0.0

- Retire the experimental site generator and its `build`, `dev` and `check` commands. Remove `site` from project and base configs. Export a saved model with `graindoc markdown api.json -o reference`, or add `"markdown": { "path": "reference" }` under `outputs` and run `graindoc`. Move guides and inline links to your docs framework and use its HTML build, preview and link checker.
  
  The workspace also retires `grain-site`, `grain-build` and `grain-content`. Rust hosts that use these libraries can pin their current versions while migrating to the Markdown export or a custom renderer.
  
  Parser configurations are validated before extraction, including during `--list` and `--show-config`. Choose one module, command or built-in parser per entry. Use `documentation_only: true` only with a command.
- Update grain-extractor-typescript to 0.4.3.

## 1.0.0

- Load declaration articles, linked targets and member previews through AQL. Server loaders can call `npmPackage(spec).getArticle(path)` or use `packageReader(db, spec)` from `@graindoc/client/helpers`. Use `packageView(index)` for local navigation. Browser imports, retries and worker shutdown are managed by `createNpmWorker`. Use `session.retry(query)` to retry a failed selection.
  
  This removes fragment generation and parsing, chunk readers, native fragment indexes, reference packs and incremental manifest publishing. Replace `outputs.fragments` with `outputs.model` pointing at a JSON file. Pass that file to inspect and typegen. Regenerate saved databases from the model and replace pack plugins with a database import. For static hosting serve `model.json` and republish the full model using the matching client and server. Replace route, overview and prefetch helpers with `openPackage`, `openDeclaration` or the corresponding React hooks. The API model format stays at version 1.
- Update grain-core to 1.0.0.
- Update grain-extractor-python to 0.1.3.
- Update grain-extractor-rust to 0.1.3.
- Update grain-resolver to 0.1.3.
- Update grain-extractor-typescript to 0.4.2.
- Update grain-registry to 1.3.3.
- Update grain-site to 0.1.3.

## 0.6.2

- Update grain-core to 0.3.0.
- Update grain-extractor-python to 0.1.2.
- Update grain-extractor-rust to 0.1.2.
- Update grain-resolver to 0.1.2.
- Update grain-extractor-typescript to 0.4.1.
- Update grain-registry to 1.3.2.
- Update grain-site to 0.1.2.

## 0.6.1

- Update grain-core to 0.2.2.
- Update grain-extractor-typescript to 0.4.0.
- Update grain-registry to 1.3.1.

## 0.6.0

- Preview or create a side-by-side Graindoc configuration with `graindoc init --api-extractor api-extractor.json`. Import the declaration entry, tsconfig and bundled packages from JSONC files with local relative inheritance. Keep existing API reports and documentation outputs in place.
- Use `extract()` from `@graindoc/cli` or `graindoc --print-model` to read the linked model from a single `graindoc.json` project without publishing its configured outputs. Select a workspace member with `filter` or `--filter`. The standalone TypeScript command also accepts repeated `--bundle` flags.
- Use `graindoc` to run Graindoc and `graindoc init` to create `graindoc.json`. The previous `grain` command and `grain.json` files remain supported. If both filenames exist in one directory, Graindoc prefers `graindoc.json`. Update explicit config paths and inheritance references when renaming a project file.
- Use tsrs by default for TypeScript extraction, reusable sessions and declaration rollups and map declarations back to local sources. The default build requires Rust 1.100. The JSDoc parser now records typedef sources and inherited events. Custom TypeScript installations use the Node bridge. Set `GRAIN_TYPESCRIPT_BACKEND=bridge` to opt into that backend.
- Publish the Graindoc SDK, framework adapters and CLI under `@graindoc`. Replace `@graindocs/` in dependencies and imports with `@graindoc/` and refresh your lockfile. Older releases remain available under the previous scope.
- Update grain-extractor-typescript to 0.3.0.
- Update grain-registry to 1.3.0.

## 0.5.1

- Update grain-registry to 1.2.0.

## 0.5.0

- Speed up linking, trimming and fragment publication for large packages. Add optional in-process TypeScript extraction with the tsrs Cargo feature and a built-in JSDoc parser. Update the registry compiler to TypeScript 7.1.2 and refresh the Fumadocs UI dependency.
- Update grain-core to 0.2.1.
- Update grain-model to 0.1.1.
- Update grain-extension to 0.2.0.
- Update grain-extractor-typescript to 0.2.0.
- Update grain-registry to 1.1.1.

## 0.4.0

- Generate an opt-in TypeScript catalog with `grain typegen` or `outputs.types`. Bind it to browser and server clients with `bindCatalog` and to hosted or local React readers with `createApiHooks`. The editor can suggest package names and public symbol paths, check declaration selectors and type streamed queries. Use `grain typegen --check` to detect stale catalogs in CI.
- Browse generated packages and exports with `grain inspect`. Show signatures and summaries with `--symbol`, select an overload with `--overload`, and use `--json` in scripts. The command accepts saved models and fragment directories. `grain metadata` now includes Python in the language list.
- Create a project with `grain init`, preview inherited configuration with `--show-config` and get editor completions from the bundled `grain schema`. Config errors include the failing field, and blocking diagnostics include package names and source locations when available.
- Update grain-extractor-typescript to 0.1.2.

## 0.3.0

- Run the nearest grain.json with bare `grain`. Group independent configs with `projects`, use `${projectDir}` in shared paths, and select builds with `--list`, `--filter`, or repeated `--config` flags. Configure Rust features, linker diagnostics, warning policy, and report diagnostics in project files.

## 0.2.1

- Update grain-registry to 1.1.0.

## 0.2.0

- Add `grain registry --format registry-cache` and `write_registry_cache` for local registry servers. Decode compact entry-point tables, look up members with `membersOf`, and optionally read private caches through the Rust addon using `@graindocs/crawler/native`. The CLI also supports `--public-tarball` for eligible pinned npm releases.
- Update grain-core to 0.2.0.
- Update grain-extractor-python to 0.1.1.
- Update grain-extractor-rust to 0.1.1.
- Update grain-resolver to 0.1.1.
- Update grain-extractor-typescript to 0.1.1.
- Update grain-registry to 1.0.0.
- Update grain-site to 0.1.1.

## 0.1.0

- Initial public release of Grain, a toolkit for extracting, linking, and serving API documentation across Rust, TypeScript, and Python.
