# M2: Markdown and API site verification

Verified locally on December 11, 2026. TypeScript and Rust source extraction and imported API models now publish alongside Markdown in one static site. The runnable [mixed-language fixture](../fixtures/generator-api/README.md) produces 111 pages: two guides and 109 API routes, including package/index pages and compiler-generated Rust implementations.

## Acceptance evidence

| Gate | Result |
| --- | --- |
| Workspace Rust tests | 28 passed, including six mixed-site integration tests |
| Full CLI conformance | 106/106 verified |
| Final generator conformance after link-override refinement | 11/11 verified |
| Static browser checks | 20 passed: nine Markdown and 11 API checks |
| Core/content/site Clippy, all targets, warnings denied | Passed |
| Workspace formatting | Passed |
| Locked release build | Passed |

[Full conformance](../benchmarks/results/generator-m2-conformance.json) retains all 95 pre-generator checks and adds six API publication behaviors to M1's five generator checks. The [final generator run](../benchmarks/results/generator-m2-generator-final.json) verifies real extraction, imported-model parity with an empty PATH, source-located guide failures and overload ambiguity, actionable missing-toolchain errors, and model/source watch additions, removals, and recovery. Rust tests also cover dependency-version selection without fallback, ambiguous versions, hidden targets, route collisions, API-only publishing, deterministic artifacts, and validated symbol-link overrides.

[API browser results](../benchmarks/results/generator-m2-api-browser.json) verify guide-to-API and API-to-guide navigation, overload selection, aliases in unified search, package/kind search context, inherited specialized signatures, Rust trait relationships, source URL rendering, exact copied signatures, and the UTF-8 byte boundaries of each linked identifier around Unicode text. The [Markdown regression run](../benchmarks/results/generator-m2-markdown-browser.json) also passes after sharing the native syntax renderer.

Both suites serve exported files through an ordinary static HTTP server. Chromium 159.0.8154.6, Playwright 1.65.1, and axe-core 4.14.0 verify no-JavaScript reading, keyboard interactions, 320px layouts, and 200% text. Tested desktop/mobile/search views have no automated WCAG A/AA violations. These checks do not establish comprehensive accessibility conformance. Screenshots were visually reviewed; the largest usability mismatch was the overcrowded Rust navigation, corrected by showing package roots and nearby declarations. API summaries and explicit overload labels make the retained Markdown theme work for reference pages.

Local screenshots are in `.grain/m2-baseline/browser/`; detailed test logs are in `.grain/m2-baseline/`. [Source and binary hashes](../benchmarks/results/generator-m2-source-hashes.json) identify the measured implementation. The checked-in model snapshot is regenerated with `graindoc run --config fixtures/generator-api/extract.json`.

## Bounded release timing

[Raw measurements](../benchmarks/results/generator-m2-timing.json) record three sequential release runs per mode on macOS 27.2.1 ARM64. Existing compiler build artifacts and OS caches were retained. These are small-fixture smoke measurements, not cold extraction, large-corpus benchmarking, or a competitor comparison. All six runs are retained, including the slower first run.

| Mode | Median process wall time | Median API load/extract/link stage | Median native render stage |
| --- | --- | --- | --- |
| Imported models | 128 ms | 2.3 ms | 75.2 ms |
| TypeScript and Rust sources | 834 ms | 707.5 ms | 74.6 ms |

Wall time includes process startup and complete file publication. `api_extract_link` includes model loading/linking in imported mode and extraction/linking in source mode. Rendering includes highlighted linked signatures. Compiler installation, network fetching, SSR, and browser latency are excluded. No Graindoc persistent cache exists; every run renders all pages. This run does not establish peak-memory or edit-to-visible budgets.

## Boundary and next milestone

M2 keeps existing API model v1 and extension protocol contracts. It reuses dependency/export resolution for authored references and preserves compiler type spans in highlighted signatures. API routes, navigation, search, diagnostics, and source links share the static publication context. Public content excludes hidden declarations and private remarks.

M3 should reuse extraction after guide-only edits, persist task results, and explain invalidation. Current preview rebuilds are conservative and may rerun compilers even for prose edits; dependency watching is not yet a complete compiler input graph. API relative-image copying, rich raw HTML, precise comment-link token positions, public artifact envelopes, version switching, and executable examples remain outside M2. See [usage and limits](generator-api.md).
