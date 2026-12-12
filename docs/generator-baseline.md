# Generator baseline and M1 evidence

Recorded December 10, 2026 (America/New_York). The standalone Markdown developer preview is implemented. These results measure the local generator; they do not reuse the older hosted API explorer or shared-cache benchmark numbers.

## Existing behavior before implementation

The checkout had no Git metadata, so the baseline is identified by a [SHA-256 source manifest](../benchmarks/results/pre-generator-source-hashes.json) covering 281 files and a preserved pre-change binary in `.grain/generator-baseline/grain`.

- `cargo test --workspace`: passed, seven actual Rust tests plus zero-test/doc-test targets.
- `cargo build -p grain-cli`: passed.
- `GRAIN_BIN="$PWD/.grain/generator-baseline/grain" node packages/conformance/suite.mjs --json`: **95/95 verified**, zero failed or unverified. [Full results](../benchmarks/results/pre-generator-conformance.json).
- Baseline binary SHA-256: `934975ad9d314cd85b8a03f599990adeb5ab3f2d334d16ef29c4de77071a5166`.

The local environment already had the required Node dependencies and pinned Rust extraction toolchain. The first new-dependency fetch failed under sandbox DNS restrictions; retrying with network access succeeded. That was setup, not a test failure. Earlier exploratory generator assertions and browser failures were fixed; the results below describe the final implementation.

## Final correctness checks

| Gate | Result |
| --- | --- |
| `cargo test --locked --workspace` | 22 passed |
| Full CLI conformance | 100/100 verified; 95 existing behaviors and five generator behaviors |
| New content/build/site crates, Clippy with `-D warnings` | Passed |
| `cargo fmt --all -- --check` | Passed |
| Chromium static-export acceptance | Nine checks passed |
| Unchanged output hashes | Identical at 1,000 and 10,000 pages |

[CLI results](../benchmarks/results/generator-m1-conformance.json) cover static output and drafts, inherited configuration paths, source-located included-link failures/recovery, stale and unowned output, and preview edits/additions/deletions/configuration failures/recovery. Focused Rust tests cover routes, anchors, duplicate identities, includes, output boundaries, unsafe content, determinism, and custom home routes.

[Browser results](../benchmarks/results/generator-m1-browser.json) use Chromium 159.0.8154.6, Playwright 1.65.1, and axe-core 4.14.0. Exported files were served through an ordinary static HTTP server. Verified desktop and search-dialog accessibility checks, 320px layouts, 200% root text size at 320px, no-JavaScript navigation, search keyboard controls/focus return/empty state, code-copy fidelity, and 404 handling. Screenshots were visually reviewed. Automated WCAG A/AA checks reported no violations on the tested views; this is not a comprehensive accessibility certification. Local screenshots and detailed logs are in `.grain/generator-baseline/`.

The browser checks found low-contrast syntax colors, non-focusable scrolling examples, an Escape-key interaction with search inputs, and an enlarged-text overflow. The implementation fixes each rather than suppressing the checks. Native code/table scrolling is keyboard accessible; the syntax palette maintains AA contrast on the white code surface.

The final release binary also passed [all five generator conformance checks](../benchmarks/results/generator-m1-release-conformance.json) and built the fixture with `PATH=/usr/bin:/bin`, without Node or Rust tools on PATH. An [implementation source manifest](../benchmarks/results/generator-m1-source-hashes.json) records the measured code and assets.

## Release publishing measurements

Machine: **Apple M1, 16 GiB RAM, macOS 27.2.1**, Rust/Cargo 1.99.0. Release binary: 13,783,056 bytes, identified by its SHA-256 in the raw report. No compilation or other performance test ran concurrently.

The [dependency-free benchmark harness](../benchmarks/generator.py) created 1,000- and 10,000-page corpora, roughly 1.2 KB of authored Markdown per page: shared includes, tables, local links, and unique Rust fences on 20% of pages. Each of three fresh-output runs included parsing, validation, HTML rendering, highlighting, bundled assets/search data, task metadata, and file publication. OS filesystem caches were **not flushed**. These are fresh-output runs, not cold-machine measurements. No extraction, install, network, SSR, or browser time is included.

| Authored pages | Median fresh-output wall time | Maximum process RSS | One prose-edit rebuild | Reported artifact bytes |
| --- | --- | --- | --- | --- |
| 1,000 | 0.320 s | 40.7 MiB | 0.513 s | 8.1 MiB |
| 10,000 | 3.446 s | 259.0 MiB | 5.550 s | 80.3 MiB |

[Raw timings, memory, stage breakdowns, work counters, and hashes](../benchmarks/results/generator-m1-2026-12-10.json) preserve every run. Artifact byte counts exclude the final ownership manifest. Each page executes a task; there are **no persistent cache hits**. The complete output is re-rendered for a no-op or one-page edit. Existing output is hashed and staged again, so edit rebuilds cost more than initial publication. Preview detection and browser polling add latency beyond these CLI edit times. The planned p95 sub-200ms edit-to-visible target is **not met or claimed by M1**.

These measurements meet the provisional fresh-build and memory budgets on this machine, but establish no speed advantage over another generator. Browser indexing/search latency on a 10,000-page corpus remains unmeasured; the full corpus is fetched and indexed lazily in a worker.

## Bounded implementation choices

- **MiniJinja:** embedded Rust templates, autoescaped metadata, deterministic static output. This avoids a runtime Node/React requirement and keeps one bundled theme small. Custom templates are deferred; no benchmark comparison against other template engines is claimed.
- **Syntect:** bundled grammars, native highlighting, and plain-text fallback. It adds binary/startup cost but requires no external highlighter process. Repeated identical blocks share results within a build. Generated syntax colors are adjusted for readable contrast. Shiki integration was not needed for this milestone.
- **MiniSearch:** pinned, vendored MIT implementation, loaded only when search is used and indexed in a worker. It needs neither a separate indexing executable nor a search service. Compared with a Pagefind integration, the tradeoff is delivering and indexing the entire corpus in the browser; large-site sharding is future work.
- **Static reader:** initial application JavaScript is 2382 bytes raw / 1002 bytes gzip. Search scripts and its library load separately. The Latin Inter font is 48,444 bytes. [Vendored versions and licenses](../crates/site/assets/vendor/README.md) are recorded and bundled. These byte counts are computed gzip sizes, not measured network transfers.

## Contracts and milestone boundary

The [authoring and output guide](generator.md), [site settings schema](generator-site.schema.json), and [representative scenarios](../fixtures/generator/scenarios.json) define the initial behavior. `grain-content` owns discovery/frontmatter/includes/source locations, `grain-build` owns task reports and staged output ownership, and `grain-site` owns rendering/search/preview. The CLI continues to expose existing extraction/linking/reporting workflows.

The Markdown fixture is executable now. Existing TypeScript and Rust extraction fixtures remain regression coverage. The removed-symbol dependency upgrade is a **contract fixture**, not an implemented guide-to-API site feature; executable integration belongs to M2/M4. Publication variants/locales, API pages, version-aware references, custom templates/MDX, and persistent incremental caching remain outside this milestone. Distribution has been checked locally on macOS; clean-machine and other-OS packaging gates belong to M5.

Reproduction commands are in the [generator guide](generator.md#verification) and [benchmark README](../benchmarks/README.md).
