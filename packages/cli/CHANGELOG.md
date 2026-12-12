# @graindocs/cli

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
