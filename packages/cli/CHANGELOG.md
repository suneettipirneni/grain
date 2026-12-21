# @graindocs/cli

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
