# Graindoc documentation generator plan

Status: historical generator roadmap. M0–M3 work is retained locally as an experiment. Active development now focuses on the [headless extraction engine](engine-performance.md); M4 is not the next milestone. See [M3 evidence and remaining performance limits](generator-m3.md).

Companion: [research and competitive assessment](generator-research-2026-12-10.md).

## Product contract

Graindoc turns Markdown, source code, and API specifications into fast documentation that stays connected as software changes.

The first audience is library and SDK maintainers with authored guides and generated references. A Markdown-only project must work without a configuration file, Node, Python, a language compiler, an account, or a hosted service. Language toolchains become necessary only when their adapters run; imported artifacts do not require those toolchains.

The same product should grow to handle packages, versions, locales, and multiple repositories. Simple projects should not have to understand those concepts. Ship a complete default experience: content, navigation, search, code highlighting, accessible styling, local preview, and deployable static HTML.

The distinguishing demonstration is a dependency upgrade: Graindoc identifies the affected guides and examples, explains unresolved references, and updates the necessary output without silently linking readers to a different version.

## Decisions to build around

1. Keep Rust as the core implementation. Preserve existing extractors, resolvers, and consumer contracts while adding the generator.
2. Default to static HTML with small optional browser enhancements. Content and ordinary navigation work without JavaScript. Search loads on demand and requires no remote service.
3. Keep ordinary authoring in Markdown. Add a small explicit syntax for symbol references, includes, and reusable content. Embedded JavaScript and MDX are not required for the initial product.
4. Use a document model and an API model connected through references. Do not encode guide pages as fake API declarations.
5. Build dependency tracking into the pipeline before optimizing execution. Conservative rebuilding is acceptable; stale output is not.
6. Reuse compiler-backed semantics. Language-specific information remains expressible through adapter-owned extensions and rendering capabilities.
7. Keep the first release focused on local builds and static deployment. Existing hosted APIs remain supported, but a platform, editor, registry service, and plugin marketplace are separate investments.
8. Treat proposed speed budgets as experiments until measured. Existing registry/SSR benchmarks are a different workload from a standalone documentation build.

## Current code: reuse, adapt, add

This inventory was prepared from source inspection. M0 has since established a fresh passing baseline; see [baseline and evidence](generator-baseline.md).

| Area | Evidence in this checkout | Planned treatment |
| --- | --- | --- |
| API identities and types | `crates/model/src/identity.rs`, `reference.rs`, `symbol.rs` | Keep API model v1. Package coordinates already include exact versions. Introduce publication and logical cross-version identities separately. |
| Dependency linking | `crates/core/src/link.rs`, `link/index.rs`; `crates/resolver` | Retain resolution semantics; expose a reusable resolution interface and record dependency evidence for authored documents. The current whole-model linking pass is not yet a fine-grained build graph. |
| TypeScript and Rust extraction | `crates/extractor-typescript`, `crates/extractor-rust` | Reuse with fidelity fixtures; record toolchain/configuration inputs. Rust currently pins a nightly toolchain; do not imply extraction is dependency-free. |
| External adapters | `crates/extension/src/lib.rs` | Preserve protocol 1. Add a versioned capability/input-declaration contract before caching arbitrary adapter processes. |
| Documentation parsing | `crates/core/src/docs.rs`, `docs/tree.rs` | Reuse relevant block/reference logic, but provide a separate authored-page parser. The current parser interprets comment tags and headings; passing full guides through it unchanged would alter content semantics. |
| Output fragments | `crates/core/src/fragments.rs`, `packages/server`, `packages/client` | Preserve existing consumers. Borrow immutable-file and manifest-publication patterns. Do not equate fragment reuse with incremental source compilation. |
| CLI/configuration | `crates/cli/src/options.rs`, `config/load.rs`, `config/input.rs` | Add site commands and settings while keeping `run`, extraction, reports, rollups, and existing path-inheritance behavior. |
| Reader interface | `apps/registry-docs`, `packages/react` | Reference for API display behavior. The standalone generator gets its own renderer and bundled theme; it does not require Next.js or React. Preserve highlighted symbol links. |
| Verification | `packages/conformance`, `examples/discordjs/benchmark` | Add generator-specific behavior checks and a separate publishing benchmark suite. Retain existing API conformance coverage. |

Avoid reorganizing existing crates merely to match the new architecture diagram. Extract shared functions when a concrete new caller needs them.

## User-facing workflow

`build`, `dev`, `check`, and `build --explain` are implemented. `check --examples` and `inspect references` below remain planned:

```sh
# A folder containing Markdown is enough.
graindoc dev docs
graindoc build docs

# A configured project includes guides and API inputs.
graindoc build --config graindoc.json
graindoc check --config graindoc.json
graindoc check --config graindoc.json --examples

# Make correctness and performance inspectable.
graindoc build --explain
graindoc inspect references <symbol>
```

`build` writes a complete site to `dist/docs` by default. `dev` uses a separate cache/output area and serves the last successful generation when a new edit fails. `check` produces terminal or JSON diagnostics; executing examples is opt-in. `--explain` reports invalidation reasons and stage timings.

Start from `docs/index.md` if present. Infer page titles and deterministic navigation from headings and paths; an optional configuration overrides order and labels. Report conflicting routes, ambiguous index pages, and invalid configuration instead of guessing silently.

Use the existing `graindoc.json` convention and inheritance rules. Add an optional `site` section, leaving `inputs`, `models`, `graphs`, and existing API outputs available. Minimal proposed shape:

```json
{
  "site": {
    "title": "Example SDK",
    "content": "./docs",
    "output": "./dist/docs"
  },
  "inputs": [
    { "language": "typescript", "manifest": "./packages/sdk/package.json" }
  ]
}
```

The configuration contract must specify defaults, input order, duplicate handling, and path origins before implementation. `graindoc build` uses this configuration; `graindoc run` keeps its established extraction/output behavior. Frontmatter provides page-local title, identifier, slug, description, navigation order, and draft status. Locale/version selectors become supported features in their milestone, not ignored settings in earlier releases.

Ordinary relative Markdown links remain supported. Typed symbol references can reuse the existing `{@link ...}` spelling. Includes resolve relative to their declaring file and retain origin spans for diagnostics. Explicit author identifiers support stable page identity; file-derived identifiers are convenient defaults but cannot survive arbitrary renames automatically.

## Pipeline and module boundaries

```mermaid
flowchart LR
    M[Markdown and assets] --> D[Authored documents]
    S[Source code or API artifacts] --> A[Language and schema adapters]
    D --> L[Reference resolution]
    A --> L
    L --> P[Pages and navigation]
    P --> H[Static HTML and assets]
    P --> Q[Search and portable data]
    B[Dependency graph and cache] -. tracks inputs and outputs .-> D
    B -.-> A
    B -.-> L
    B -.-> P
```

Add only three initial internal crates:

- `grain-content`: authored documents, source spans, frontmatter, includes, page identities, and publication context. Reuse compatible API reference types without making documents API packages.
- `grain-build`: task graph, input fingerprints, artifact storage, scheduling, cancellation, and explain output. It knows tasks and dependencies, not HTML layout.
- `grain-site`: route planning, templates, theme assets, navigation, search integration, HTML rendering, and preview server. The CLI orchestrates these with the existing extractor/linker crates.

Keep search and theme implementations behind small internal interfaces. Select a Rust-compatible templating/highlighting stack and a static search implementation through a bounded M1 comparison: binary distribution, initial bytes, indexing cost, accessibility, and preservation of symbol-link spans. Do not build a general template language, search engine, or syntax grammar ecosystem.

### Identity and reference rules

Maintain three distinct concepts:

- Exact API identity: the existing versioned package/symbol coordinate.
- Logical identity: a stable key used to relate a page or symbol across releases, with explicit mappings for renames and moves.
- Publication context: project, release, locale, platform/features, and dependency scope determining which occurrence and route the reader sees.

A reference retains its authored selector, origin span, resolved target, and resolution provenance. Public export paths and declaration identities remain distinct so aliases and re-exports work correctly. Logical equivalence across programming languages requires an explicit or authoritative mapping.

An absent version uses the originating publication's resolved dependency scope. An explicit version is honored. Ambiguity produces a diagnostic. There is no silent fallback to latest. Version switching preserves the logical item when present; otherwise the interface explains its absence and offers the target version's index. Locale fallback is similarly explicit.

### Incremental correctness

Separate the software dependency graph from the build dependency graph. Record file reads, directory/glob membership, source includes, configuration, tool/adapter versions, build variants, lookup namespaces, and output ownership. Lookup dependencies must include failed and ambiguous resolutions: adding a previously missing symbol must invalidate the relevant page.

Use content digests for correctness; file timestamps and watcher events are scheduling hints. Cache extraction separately from page rendering. A prose edit must not invoke source compilers. A compiler may still reanalyze an entire package; Graindoc should not promise symbol-level incremental compilation from every toolchain.

Cache built-in extraction only when all relevant compiler/project inputs can be accounted for. Protocol-1 custom adapters without trustworthy input declarations rerun conservatively. Unknown environment/network dependencies disable reuse unless explicitly pinned. A cached extracted artifact can still avoid downstream work when its content is unchanged.

Schedule with bounded workers. Propagate invalidation through changed results, not merely through tasks that reran. Shared navigation, templates, configuration, or a search backend may cause broad work; expose that honestly. Partial search updates are a separate measured capability, not an assumed property of any search library.

Stage a build generation before marking it successful. Reject unsafe output roots, manage only owned output files, and remove stale owned routes after deletions. Failed builds retain the previous successful preview and do not advertise an incomplete output as publishable. Specify recovery behavior and test it on supported operating systems rather than assuming directory replacement is universally atomic.

## Milestones and exit criteria

### M0 — Baseline, contracts, and representative fixtures

Implementation status: baseline captured with 95/95 existing conformance checks passing. The Markdown fixture, site settings schema, authored-content contracts, and release benchmark harness are implemented. The dependency-upgrade scenario is an explicit contract fixture; connecting it to generated API sites remains M2/M4. See [baseline and evidence](generator-baseline.md).

Deliver:

- Current build/test/conformance results with failures separated from toolchain setup problems.
- Reviewed contracts for authored documents, publication context, routes, configuration, and diagnostics.
- Fixtures for a small Markdown site, a TypeScript library, a Rust library, and a dependency upgrade that breaks a referenced symbol.
- A reproducible release-mode benchmark harness with stage timing, peak memory, work counters, and output hashes.

Exit: existing behavior is recorded; new fixture expectations are explicit; no claim of current conformance depends on an older report. The first fixture includes nested links, Unicode, code examples, assets, and a base-path deployment.

### M1 — Complete Markdown site, developer preview

Implementation status: implemented as the Markdown developer preview. `build`, `check`, and `dev`, static search, responsive theme, output ownership, source-located link validation, and preview recovery are covered by Rust, CLI, and browser checks. M3 now supplies persistent reuse. See [usage and limitations](generator.md).

Deliver `graindoc build` and `graindoc dev`; authored-page parsing; route planning; a bundled responsive theme; syntax highlighting; navigation/TOC; static local search; assets, sitemap, and 404 output; initial task identities and dependency recording.

The first implementation may rebuild broadly, but it must expose stages and record enough dependency information to evolve without replacing the pipeline. Common formatting includes tables, code blocks, callouts, and source includes. Keep additional directive syntax small.

Exit: a user with only the Graindoc binary and a Markdown folder can build and preview a useful site. Content and navigation work with JavaScript disabled. Search works without a remote service. Keyboard navigation, visible focus, semantic headings, 320px layouts, 200% text, nested hosting paths, missing links, and route collisions are checked in rendered output. Watch mode handles additions, edits, and deletions.

### M2 — Authored guides and accurate API references together

Implementation status: implemented. Live TypeScript/Rust extraction and imported models publish with Markdown, shared resolution, linked signatures, API navigation/search, and preview recovery. See [usage](generator-api.md) and [verification](generator-m2.md).

Connect existing TypeScript and Rust adapters and imported API models to the site. Add package overview and declaration pages, linked signatures, overloads, trait/implementation relationships, inherited-member views, and source links. Resolve guide-to-symbol and symbol-to-guide references through a shared publication context. Add one common search/navigation experience for guides and APIs.

Exit: the same generator publishes a small Markdown site and mixed-language library docs. Real fixtures retain the API semantics promised by the adapters. Unavailable toolchains give actionable errors; pre-extracted models can be rendered without those toolchains. A guide reference to a nonexistent symbol reports the original file/line. A symbol added later clears that diagnostic.

### M3 — Persistent incremental builds and explainability

Implementation status: implemented with verified selective page/extraction reuse, bounded rendering, reverse dependency records, journaled publication, corruption/interruption recovery, and clean-build parity. Global metadata changes still invalidate broadly; see [usage](generator-incremental.md) and [measurements](generator-m3.md).

Enable persistent task results, extraction reuse, bounded parallel execution, reverse dependency tracking, output manifests, and `--explain`. Validate deletions, renames, configuration changes, adapter changes, and interrupted writes. Compare candidate search-index strategies against actual update budgets.

Exit: a prose edit makes zero extractor calls. Unrelated pages are reused when global inputs are unchanged. A changed include updates every consumer. A changed symbol updates its dependent pages. Every incremental edit sequence matches a clean build semantically and, for deterministic artifacts, byte-for-byte. Failed or corrupted cache entries recover without stale success.

Publish measurements against the provisional budgets; if a budget is missed, identify its dominant stage and decide whether to optimize or revise scope before advertising speed.

### M4 — Versions, change impact, and executable examples

Add independently versioned packages, publication manifests, explicit aliases/redirects, version-aware search, and cross-version identity mappings. Extend existing API report behavior with documentation impact reporting. Add opt-in example runners for TypeScript and Rust through a language-neutral runner contract, recording toolchain/dependency context and timeouts.

Exit: upgrading a fixture dependency produces a reviewable list of affected guides/examples; removed references fail the configured check; examples test against the intended version; missing counterpart pages are explained during version switching. Search defaults to the active publication context. The same cache remains correct across variant and dependency changes.

`check` validates references without executing arbitrary examples; `check --examples` explicitly invokes configured runners. Example validation is a separate stage and does not run on each preview keystroke. API report changes are not automatically labeled breaking changes unless an adapter implements that analysis.

### M5 — Public beta: schema docs, portability, and migration

Add OpenAPI as a first-class schema adapter, preserving operations, parameters, responses, schema references, and source locations. Declare a tested OpenAPI version/subset and diagnose unsupported constructs. An interactive request console is a later enhancement.

Publish a versioned site-artifact envelope referencing compatible API models, authored content, routes, assets, diagnostics, and provenance. Exclude machine-specific paths and private metadata from public output. Validate artifact paths and manifests on import. A clean machine can rebuild the default site from the artifact without original source compilers.

Add explicit locale configuration/fallback, and composition of pinned artifacts from independently built projects. Translation production is out of scope. Prevent duplicate identities/routes and reject incompatible artifact formats. Accept locally supplied pinned artifacts first; automatic remote resolution can follow.

Provide one documented Markdown migration path with URL/anchor mapping and an unsupported-feature report. Existing `run` and API consumer workflows continue to pass their compatibility checks. Package the binary for supported macOS, Linux, and Windows targets, with checksums and clean-machine smoke tests.

Exit: a beta user can publish a real versioned project, run validation in CI, migrate a bounded existing docs site, and deploy on an ordinary static host. At least three representative adopter evaluations are completed or explicitly recorded as outstanding external validation; automated tests cannot substitute for those evaluations.

## Performance and validation

Provisional budgets on a declared reference machine:

| Measurement | Initial target |
| --- | --- |
| Cold 1,000-page Markdown build | Under 2 seconds |
| Cold 10,000-page Markdown build | Under 15 seconds |
| Isolated prose edit to visible preview | p95 under 200 ms |
| Search reflects that edit | Under 1 second |
| Peak publishing memory, 10,000 pages | Under 1 GB |
| Initial default prose-page JavaScript | Under 30 KB compressed, search separate |

Pin corpus sizes, highlighting, validation, minification, search, machine, tool versions, and build flags. Benchmark release binaries without concurrent builds. Separate installation, extraction, publication, and browser measurements; also report full end-to-end time. Do not omit failures or compare unequal output capabilities.

The edit suite covers no-op rebuilds, text edits, new/deleted pages, renames, includes, new/resolved/ambiguous references, API changes, adapter/config/theme changes, lockfile changes, variants, locale additions, and cache corruption. Compare every sequence to a clean build. Track useful-work counters as well as timing to catch accidental compiler invocations and whole-site rebuilds even on noisy CI.

Extend `packages/conformance` with a generator profile covering product behaviors. Use focused unit checks for parsing/resolution/invalidation, end-to-end CLI fixtures for publication, and browser checks for reader behavior. Existing Rust tests and relevant API conformance remain regression gates. Rendered evidence must confirm mobile and accessibility behavior rather than relying on CSS inspection alone.

Competitor comparisons use current optimized configurations on matching workloads. Broad comparisons and performance runs happen at milestone gates, not after every small edit.

## Execution order and first work packages

The dependency order is M0 → M1 → M2 → M3 → M4 → M5. Incremental task identities start in M1; optimization comes after a real site and API path exist.

Release checkpoints: M1 is a Markdown developer preview; M3 is a usable generator alpha with measured incremental behavior; M4 is the candidate for testing the distinctive maintenance workflow; M5 is the broader public beta. Users can get value before every advanced publishing capability is complete.

The first implementation packages should be independently reviewable:

1. Record the baseline and add generator fixtures/harness plus schema examples.
2. Add authored document parsing, source spans, frontmatter, identity, and route rules.
3. Add the task interface, deterministic output manifest, and `graindoc build` path.
4. Add the default static renderer/theme, assets, navigation, and code highlighting.
5. Add static search and `graindoc dev`, then complete the M1 browser acceptance checks.
6. Connect existing API extraction/import and guide references for M2.

Detailed task expansion for later milestones follows evidence from the earlier ones. Do not estimate calendar dates before the baseline and first renderer/search measurements establish effort. Each milestone ends with a working example, evidence against its acceptance criteria, and a short list of remaining limitations.

## Scope controls and open technical decisions

The product direction and milestone order are ready to implement. Three decisions are deliberately bounded experiments rather than architectural commitments: template/highlighter/search libraries in M1, search update granularity in M3, and the artifact envelope's encoding in M5. Each is decided by the stated acceptance criteria before its dependent milestone ships.

Preserve the current API model and extension protocol while introducing new contracts explicitly. Do not silently change the meaning of an existing version. Adding precise source spans or build-input declarations may require new envelopes or negotiated capabilities; old adapters get conservative behavior.

Defer hosted collaboration, automatic AI prose generation, an extension marketplace, many new source-language parsers, custom compiler frontends, and full PDF publishing. Optional framework islands, agent/MCP access, and remote artifact registries should consume stable core outputs later.

The main risk is spending all effort on infrastructure before a user has a good docs site. M1 prevents that. The second risk is sacrificing language fidelity for uniformity. M2's fixtures prevent that. M3 and M4 then establish the speed and maintenance advantage that justify building Graindoc.
