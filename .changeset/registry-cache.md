---
"grain-cli": minor
"grain-core": minor
"@graindocs/model": minor
"@graindocs/crawler": minor
---

Add `grain registry --format registry-cache` and `write_registry_cache` for local registry servers. Decode compact entry-point tables, look up members with `membersOf`, and optionally read private caches through the Rust addon using `@graindocs/crawler/native`. The CLI also supports `--public-tarball` for eligible pinned npm releases.
