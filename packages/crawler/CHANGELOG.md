# @graindocs/crawler

## 0.3.0

- Add adaptive parsing to the optional native crawler. Index entry points and member relationships for faster repeated navigation in both JavaScript and Rust.

## 0.2.0

- Add `grain registry --format registry-cache` and `write_registry_cache` for local registry servers. Decode compact entry-point tables, look up members with `membersOf`, and optionally read private caches through the Rust addon using `@graindocs/crawler/native`. The CLI also supports `--public-tarball` for eligible pinned npm releases.
- Update @graindocs/model to 0.2.0.

## 0.1.0

- Initial public release of Grain, a toolkit for extracting, linking, and serving API documentation across Rust, TypeScript, and Python.
