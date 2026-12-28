---
"@graindoc/reference": major
---

Use one declaration reader for SDK navigation and React rendering. Replace `@graindoc/reference/release` and its `fromRows`, `bindDeclarations` and `stableReference` helpers with `packageView(index, { getDeclaration })` from `@graindoc/reference/server`. Supply the index from `reader.getPackageIndex()` and use `reader.getDeclaration(id)` for reads. The shared reader caches each declaration promise. Hosts that need cross-ID batching can batch their own reads.

When using `client/npm/release`, branch on `page.status` before reading `release` and `details` on success (`ready`) or `message` on failure (`failed`). Pass a loaded release and details to `provideRelease`. The explorer now offers explicit pagination and retry.
