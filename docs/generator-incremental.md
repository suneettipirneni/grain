# Incremental builds

M3 adds persistent extraction and page results, bounded rendering, changed-file publication, and explanations of cache reuse. Caching is enabled by default for `build`, `check`, and `dev`.

```sh
graindoc build --config graindoc.json --explain
graindoc build --config graindoc.json --json
graindoc dev --config graindoc.json
# Recompute without reading or writing persistent task results.
graindoc build --config graindoc.json --no-cache
# Select a disposable cache location and bound parallel page rendering.
graindoc build --config graindoc.json --cache-dir .grain/my-cache --jobs 4
```

The default cache is `.grain/cache/<project-key>`, separated by content/configuration and draft/preview context. `--jobs` accepts 1–32; the default is available CPU parallelism capped at four. Cache paths must stay outside content and output and use a dedicated empty directory or an existing Graindoc-owned cache. Cache data is local, disposable, and may contain untrimmed API models; never deploy it. Removing it causes a fresh computation. It is not a portable interchange format and currently has no size-based eviction policy.

## What gets reused

A normal guide-only prose edit makes **zero extractor calls** when the built-in extraction input boundary is cacheable. The edited page and pages depending on it render again; unrelated pages reuse verified HTML. Shared include edits invalidate their consumers. Changed API symbols invalidate their own pages, containing views, and referencing guides. Removing targets or anchors still fails validation; a failed generation cannot cache a successful-looking page result.

The first implementation deliberately keeps global invalidation for changes to route/anchor inventories, export resolution, theme/engine identity, publication settings, or navigation visible on a page. A renamed heading or new route can therefore invalidate many pages. Markdown discovery/parsing, API indexing, search serialization, and output ownership validation still inspect the publication on every build. This is persistent selective execution, not a claim that every edit is proportional only to the changed file.

Built-in extraction stores the linked publication as one task. A source or lockfile change currently reruns that batch; separate per-package extraction tasks are future optimization. TypeScript workspace extraction retains its existing bounded worker behavior. The site renderer runs at most the configured number of workers and merges results in document order. Serial, parallel, cached, and uncached builds produce identical deterministic artifacts for the same inputs.

## Input boundaries

Cache keys cover effective extraction configuration, source/dependency trees, observed TypeScript compiler/config/source-map inputs, dependency-resolution directory listings, ancestor lock/configuration files, installed compiler files, the Graindoc executable, and an environment digest for source builds. Environment values are not written to reports or cache metadata. Imported models need no source compiler and avoid that environment/toolchain dependency.

Rust build scripts, procedural macros, include macros, redirected/conditional module paths, source inputs overlapping the guide directory, protocol-1 external extractors, and custom documentation parsers, and custom compiler/runtime hooks rerun conservatively. These cases can read inputs that their current contracts do not fully declare. The report names the reason. Their unchanged generated pages can still be reused downstream. No new extension protocol or API model version is required.

On Unix, file-content digest memoization checks device, inode, size, modification time, and change time, including nanoseconds. A same-size edit with a restored modification time still invalidates. Changed files are rehashed; missing files and directory entries participate in invalidation. Other platforms hash file contents without this metadata shortcut. The cache is for a trusted local filesystem; `--no-cache` is available for a fresh computation.

Preview watches the discovered input files, dependency trees, resolution listings, and inherited configurations in addition to Markdown/assets. It polls every 250 ms. Browser live reload adds its own polling interval, so CLI build duration is not edit-to-visible latency.

## Explanations and reports

`--explain` distinguishes disabled/empty/corrupt caches, changed input keys, conservative extraction, and verified reuse. `--json` adds these work counters:

| Counter | Meaning |
| --- | --- |
| `rendered_pages`, `reused_pages` | Pages rendered or restored from verified task results |
| `extractor_runs` | Configured extraction inputs executed in this build; workspace inputs may fan out internally |
| `extraction_cache_hits` | Linked publication restored without running configured extractors |
| `workers` | Maximum workers used for pending page renders |
| `written_files`, `reused_files`, `removed_files` | Owned artifacts replaced, retained, or removed during publication; excludes the ownership manifest |

`check` can populate/reuse task caches but does not publish files. Its publication counters remain zero. Preview's local `/_grain/status` endpoint includes the latest successful generation's work counters.

The internal `.grain-build.json` format is now version 2. It records stable task fingerprints, input edges, reverse dependencies, and source fingerprints. Runtime cache-hit reasons and timings remain in the CLI report, so cache state does not change exported bytes. `.grain-site.json` remains ownership format 1.

## Failure and publication behavior

Cache entries carry a schema version and content digest. Writes use temporary files and atomic replacement. Disposable cache entries do not force a disk sync per page; integrity failures after a power loss become cache misses. Truncated entries, incompatible payloads, and checksum failures become misses. Concurrent cache writers cannot expose a partial entry. Changes detected during hashing or between extraction input snapshots cause a retryable error.

Publication validates ownership even when every page was cached. User-edited generated files still cause a refusal, and unrelated output files are preserved. An unchanged generation leaves existing files untouched. Small updates stage only changed artifacts, save originals, journal the operation, atomically replace individual files, and commit the ownership manifest last. The next publisher recovers an interrupted transaction before validating output. Large initial replacements retain directory staging and recovery. Tests cover both recovery paths and rollback after a late destination conflict.

The preview server continues to swap complete immutable in-memory generations. An external server reading a production directory during a changed-file publication can briefly observe files from both generations; deploy the completed export through your host's atomic release mechanism when that matters. Journaling protects against interrupted processes; it is not a promise of power-loss durability on every filesystem.

See [M3 measurements and verification](generator-m3.md) for performance boundaries and the search-strategy comparison.
