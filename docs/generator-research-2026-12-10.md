# Graindoc: documentation generator research

Research date: December 10, 2026. This is a product recommendation based on current primary documentation and selected maintainer discussions. No comparative builds or user interviews were performed. Historical incidents are evidence of failure modes, not measurements of today's releases. Proposed performance budgets below are hypotheses to test.

## Recommendation

Build a fast, local-first documentation compiler that takes a project from a Markdown folder to a versioned, multi-package reference site. Its distinctive promise should be that guides, APIs, examples, and dependency versions stay connected as software changes.

The initial audience should be library and SDK maintainers who have both authored guides and generated reference documentation, especially projects with multiple packages or programming languages. A small Markdown-only project should still be an excellent experience. Enterprise publishing should be an extension of the same model, not the first delivery milestone.

Speed, a Rust implementation, multiple languages, a good theme, or an MCP endpoint are insufficient individually. The opportunity is a coherent workflow with measurable correctness and performance advantages. It is not an established unoccupied market.

## What already exists

| Tool or family | Capability to respect | Implication for Graindoc |
| --- | --- | --- |
| Docusaurus | Mature docs versioning; native build-tool investment, persistent caching, and SSG workers. | Benchmark its optimized configuration, not an old webpack baseline. Its own versioning guide warns about maintenance and build cost. |
| VitePress | Markdown authoring, Vue customization, static output, and fast client navigation. | A pleasant preview and polished docs shell are baseline expectations. Framework-free authoring must remain useful when users customize. |
| Starlight | Default Pagefind search; community integrations for TypeDoc, OpenAPI, and versioning. | Integration work is an opportunity, but these capabilities are not absent. |
| Sphinx and mkdocstrings | Semantic cross-references, API documentation, inventories, and existing example-testing workflows. | Reuse established semantic tooling and inventory conventions. Avoid claiming that cross-project links or doctests are new. |
| TypeDoc and rustdoc | Ecosystem-specific API semantics and documentation workflows. | Language fidelity is the entry requirement; a universal renderer must preserve it. |
| Doxygen and DocFX | Existing combinations of reference generation, narrative content, and multiple outputs. | “Guides plus API docs” and “language-neutral intermediate data” have substantial prior art. |
| Antora | Component versions assembled from multiple content sources; resource IDs independent of published URLs. | Multi-repository publishing and stable references are mature ideas to learn from. |
| Hugo and Zola | Single-executable static generation. Hugo also documents content dimensions for language, version, and role. | A fast binary or configurable publication matrix is not a unique proposition. |
| Mintlify | Imports SDK artifacts from TypeDoc, DocFX, Javadoc, Sphinx, phpDocumentor, and Go; provides docs MCP with version/language filtering. | Multi-language references and agent access are already shipping in a direct competitor. |
| Zensical | Rust/Python generator with an explicitly overlapping roadmap for richer API references, cross-language connections, and publishing workflows. | Treat it as a direct strategic competitor. Distinguish roadmap items from shipped functionality. |

Evidence: [Docusaurus build configuration](https://current.docusaurus.io/docs/api/docusaurus-config), [Docusaurus versioning](https://docusaurus.io/docs/versioning), [VitePress architecture](https://vitepress.dev/guide/what-is-vitepress), [Starlight integrations](https://starlight.astro.build/resources/plugins/), [Sphinx inventories](https://www.sphinx-doc.org/en/master/usage/extensions/intersphinx.html), [mkdocstrings inventories](https://mkdocstrings.github.io/usage/), [Doxygen](https://www.doxygen.nl/), [DocFX](https://dotnet.github.io/docfx/), [Antora components](https://docs.antora.org/antora/latest/component-version/), [Antora resource IDs](https://docs.antora.org/antora/latest/page/resource-id/), [Hugo features](https://gohugo.io/about/features/), [Zola](https://www.getzola.org/), [Mintlify SDK artifacts](https://www.mintlify.com/docs/api-playground/sdk-reference-setup), [Mintlify MCP](https://www.mintlify.com/docs/ai/model-context-protocol), [Zensical roadmap](https://zensical.org/roadmap/).

## Most valuable opportunities

### 1. Dependency-correct references and change impact

Existing references often require explicitly configured external inventories or package-to-URL mappings. Sphinx and TypeDoc already solve important parts of linking. The remaining hypothesis is that maintainers will value automatic resolution against the actual dependency graph, plus actionable diagnostics when it changes.

Example: a guide for SDK A v2 links to a symbol from dependency B v3. Graindoc should retain that version context, detect that the symbol was removed in a dependency upgrade, and identify the affected guide and code example. Falling back to an unrelated current version must be visible and configurable.

Use separate identities for a logical symbol and its versioned occurrence. Include ecosystem, package, public export path, and relevant build variant. Do not guess that two similarly named APIs in different programming languages are equivalent; record those relationships explicitly or derive them from authoritative schemas.

The hard parts are aliases, re-exports, overloads, multiple installed dependency versions, target-dependent APIs, and external documentation that lacks precise version metadata. Report unresolved or ambiguous cases honestly. A working URL alone is not proof that the destination describes the correct API.

Prior art: [Sphinx Intersphinx](https://www.sphinx-doc.org/en/master/usage/extensions/intersphinx.html), [TypeDoc external mappings](https://typedoc.org/documents/Options.Comments.html), [Antora resource IDs](https://docs.antora.org/antora/latest/page/resource-id/).

Priority: highest potential differentiation; technically difficult. Evidence supports the integration burden, but demand and willingness to migrate need user validation.

### 2. Incremental builds whose correctness is inspectable

A 2025 Docusaurus discussion records memory and file-limit problems while evaluating tens of thousands of documents. Maintainers described improvements and recommended partitioning large sites. This demonstrates a real scale problem, not a universal current performance limit. Docusaurus has since documented substantial optimization options, so a fair comparison must enable them.

Graindoc should track dependencies among source files, extracted symbols, examples, includes, routes, navigation, and search shards. An ordinary text edit should avoid rerunning API extraction. A symbol change should invalidate its consumers. Changes to templates, shared navigation, or global configuration may legitimately touch most pages.

Expose why each artifact rebuilt. Include adapter versions, compiler settings, relevant dependency locks, and declared external inputs in cache keys. Extensions that do not declare dependencies require conservative invalidation. Cache correctness is part of the product: Zensical's build troubleshooting currently acknowledges cases requiring a clean cache.

Evidence: [Docusaurus large-site discussion, February–June 2025](https://github.com/facebook/docusaurus/discussions/10895), [current build options](https://current.docusaurus.io/docs/api/docusaurus-config), [Zensical build troubleshooting](https://zensical.org/docs/usage/build/).

Priority: essential. A native parser is only one stage; compiler extraction, highlighting, search indexing, output I/O, and deployment can dominate the full workflow.

### 3. One workflow that gets more capable gradually

Support these progression points without requiring an authoring rewrite:

| Project stage | Expected experience |
| --- | --- |
| Small | A folder of Markdown, inferred navigation, local preview, accessible default theme, static search, and a deployable directory. |
| Library | Add API artifacts, symbol references, included source examples, and useful diagnostics. |
| Product | Add packages, independently released versions, locales, redirects, search filters, and shared content. |
| Large organization | Assemble independently built documentation artifacts from multiple repositories with pinned manifests and explicit ownership. |

Core authoring should use standard Markdown with a small, documented extension syntax. Theme tokens and template slots should cover ordinary branding. Framework integrations and interactive components can be optional capabilities with explicit runtime costs.

This is mainly an execution opportunity. Starlight already offers relevant plugins; Antora handles distributed component versions; Zensical is pursuing progressive configuration. Graindoc would need to demonstrate fewer integration failures and less maintenance for representative projects.

### 4. Documentation checks that understand code changes

Combine unresolved-reference checks, public API documentation coverage, snippet extraction, opt-in example compilation/execution, and API change reports. The useful output is an actionable relationship: “this signature changed; these two guides and three examples depend on it.”

Doctests are established functionality in [Sphinx](https://www.sphinx-doc.org/en/master/usage/extensions/doctest.html) and [rustdoc](https://doc.rust-lang.org/rustdoc/write-documentation/documentation-tests.html). [Mintlify](https://www.mintlify.com/library/mintlify-ci-cd-preview-deployments) also documents local validation and CI linting. Graindoc's opportunity is orchestration across languages and release contexts, with consistent diagnostics.

Do not promise automatic detection of every stale explanation or universal semantic-versioning correctness. Checks can prove specific properties: a symbol exists, an example compiles, a declared assertion passes, a reference resolves in a pinned version. They cannot prove arbitrary prose remains true.

Priority: high when built on the same dependency model; stage execution separately from fast preview so expensive tests do not block every keystroke.

### 5. Portable artifacts and adoption without a full migration

Publish a versioned documentation artifact with content, API information, references, source provenance, diagnostics, and asset dependencies. Render it as a standalone site, Markdown, or machine-readable data. Permit existing websites to consume it.

Keep source extraction separate from publication: extract once with the appropriate toolchain, then render without installing every language toolchain on the site builder. Existing formats should be importable where practical. An artifact importer must state what semantic information the source format lacks.

A local CLI query such as “show this symbol at the dependency version used by this project” is more valuable than another undifferentiated chat widget. MCP can expose the same data later. Mintlify already has version-filtered docs MCP, so protocol support alone is not a differentiator.

Self-hosting is also not categorically absent from commercial tools: [Mintlify documents Enterprise self-hosting and static export](https://www.mintlify.com/library/mintlify-self-hosting). Graindoc's proposed advantage is making portable builds and independent deployment the ordinary developer workflow.

Priority: high for adoption and integration, but publish a small stable contract before attempting a universal documentation interchange standard.

## Architecture constraints

“Language agnostic” should mean that the core pipeline is independent of a source language and adapters have a public protocol. It cannot mean one shallow parser correctly understands every language.

Use a small shared model for identities, documentation blocks, reference edges, source locations, and signatures, with explicit language-specific extensions for traits, overloads, decorators, generics, lifetimes, and other semantics. Maintain fidelity fixtures for each supported adapter.

Prefer compiler or established documentation-tool output when accurate semantics require it. Allow adapters written in different languages to communicate through a versioned process protocol. Track capabilities and diagnostics rather than silently erasing unsupported constructs.

Static extraction and dynamic introspection are different modes. [Sphinx autodoc](https://www.sphinx-doc.org/en/master/usage/extensions/autodoc.html) imports documented modules; [mkdocstrings' Python handler](https://mkdocstrings.github.io/python/) uses Griffe's AST analysis and can also introspect. Graindoc should make execution requirements clear and isolate opt-in executable examples. Static extraction alone does not guarantee complete dynamic-language API fidelity.

Separate authored-document content from API-specific structures within one reference graph. Guides must not be forced to look like declarations. Keep a standalone HTML renderer so ordinary users do not need to assemble a React application.

## Performance experiment

Do not publish a “fastest” claim before reproducible end-to-end measurements. Competitor-owned comparisons can suggest workloads but do not establish a fair ranking.

Measure:

- Cold installation separately from cold compilation and site generation.
- No-change warm build, one-page edit, one-symbol edit, shared include edit, deletion, rename, theme change, and version addition.
- Peak memory, cache size, output size, browser JavaScript, navigation latency, and search readiness.
- A repeated edit sequence with an output comparison against a clean build to detect stale caches.

Use small authored docs, 1,000 and 10,000-page corpora, a large generated API corpus, and a multi-package/version/locale corpus. Publish hardware, OS, pinned versions, build flags, content sizes, code-block distribution, and raw results. Compare equivalent features, including highlighting, search, link validation, and minification. Report compiler extraction separately and include it in full clean-build totals.

Initial engineering targets, subject to measurement: under 2 seconds for a 1,000-page Markdown build and under 15 seconds for 10,000 pages on a declared reference machine; p95 under 200 ms for an isolated prose preview edit and under 1 second for its search update; under 1 GB peak memory for the 10,000-page publishing stage; under 30 KB compressed initial JavaScript for the default prose page, with search loaded separately. These are proposed budgets, not Graindoc results. Source compilers need separate budgets.

Use optimized Docusaurus, Starlight, VitePress, Zensical, and Hugo/Zola for relevant publishing comparisons, and native language tools for extraction fidelity and cost. Prefer distributions and repeated runs over a single best time.

## Scope and decision gates

1. Establish a complete Markdown-to-static-site path, excellent navigation/search, and observable build performance. Validate the simple case before adding infrastructure.
2. Prove two materially different source-language adapters plus one schema adapter, such as TypeScript, Rust, and OpenAPI. Existing code is an asset to evaluate, not a constraint on product design.
3. Demonstrate a real dependency upgrade that automatically identifies affected references/examples and produces correct versioned output.
4. Validate multi-package releases and independent artifact composition. Add broader adapters when an adapter author can implement one without changing the core.

The current workspace README describes a language-neutral API extractor/linker with several consumers. Its fidelity document lists remaining guide-navigation, version-navigation, and search gaps. These are documentation claims, not a fresh code audit. The architectural reset is to make a complete documentation generator the user-facing product, while extraction and linking become reusable subsystems.

Before committing to the broader roadmap, recruit several maintainers using different existing stacks. Observe setup, ordinary edits, version upgrades, and migration problems. Require a demonstrable benefit on real projects: materially faster full workflows, fewer integration steps, or detection of consequential documentation errors. If users only value faster Markdown rendering, existing generators are strong alternatives and the semantic platform investment may not be justified.

Defer a hosted editor, broad AI authoring, an extension marketplace, custom compiler implementations for many languages, and universal PDF fidelity. They increase scope before the core advantage is proven. Preserve URLs, anchors, and original content during migration; emit a compatibility report for unsupported syntax and plugins.
