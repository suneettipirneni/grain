# Graindoc API Model v1

A Graindoc model is a UTF-8 JSON document. The top-level `format_version` identifies the wire contract and `packages` contains the documented packages. A consumer should reject a version it cannot interpret. Within the same version, it should ignore unknown fields and preserve them if it rewrites the document.

The schema is shipped by `@graindoc/model` as `@graindoc/model/schema-v1.json`. The Rust definitions live in `crates/model`. Clients can consume the file without the compiler, package manager, lockfile, or extraction workspace.

## Identity and navigation

- `package.id` is the ecosystem, canonical package name, and exact version. npm and pnpm share the `npm` ecosystem. uv uses `pypi`. Additional ecosystem identifiers can be introduced by an extractor.
- `symbols` contains declarations keyed by their opaque `id`. A declaration has a kind, a canonical path, and an optional containing declaration. Kinds can be added by extractors. Some symbols share a path, including overloads and merged declarations.
- Each `exports` record carries a symbol path relative to its entry point. An absent `entry_point` names the unconditioned package root. An explicit entry point has a `path` and an optional set of string `conditions`, for example `{"path":"./http-only","conditions":["import"]}`. An empty symbol path names the overview for that entry point. Aliases and re-exports can point to the same declaration ID across entry points. Wildcard rules carry `glob` and expand across re-export chains as the required models become available. Materialized routes carry `generated`. Type-only exports carry `type_only`.
- A `Reference` retains its selector and may include a `target` ID or a URL. When its `entry_point` specifies only a path, Graindoc considers every variant for that path. A conditions selector matches an exact set, independent of condition order. If multiple declaration IDs still match, the reference stays unresolved. Consumers can show its original spelling or defer it until more information is available.
- The documentation layer preserves Markdown and parsed summaries, sections, references, and doc inheritance. When inheritance supplies the displayed documentation, `authored` preserves the original content for relinking. Consumers should render Markdown according to their publisher's existing content security policy.
- `documentation.content` is an optional tree of public blocks. A node has a `kind` and can have `text`, ordered `children`, a `reference`, and `attributes`. Containers include paragraphs, lists, code blocks, tables, sections, and admonitions. Sections can carry a `role` such as `param` and a `name`. A link node uses the same reference contract as a declaration link. Consumers can render the tree directly or use the Markdown as a fallback for older models and producers. Treat `html` nodes as source text unless your renderer sanitizes them.
- Signatures carry an excerpt and declaration-wide references. Use `result_type`, `parameters[].type`, and `declared_type` to link specific types. `generics`, `constraints`, and `heritage` expose generic defaults and bounds, predicates, and relationships such as inheritance. Generic declarations have a `binding` ID that can be looked up like a named type.
- Each type expression has source text and references. A reference can include its spelling and a half-open UTF-8 byte span into the expression. The same name can appear more than once, and merged declarations can offer multiple targets for a single span. The crawler’s `resolveType` converts these byte spans into ordered display segments with their resolved targets.
- For the full declaration, `signature.excerpt_references` uses the same half-open UTF-8 ranges relative to `signature.text`. Use `resolveSignature` to segment the complete excerpt. Graindoc’s Markdown renderer uses link-capable HTML when the excerpt has a resolvable range.
- `inherited_members` links each inherited view to its original declaration. An optional `signature` gives the member's types as seen from the derived declaration. Use the target's signature when the view omits one and follow the target for the original documentation.
- `events` lists event names and typed listener parameters. An event can point to the declaration that supplies its payload and documentation. A parameter can carry `default: { "text": "false", "origin": "source" }`. The value's spelling is kept as text, and its origin can identify source code, authored documentation, or another producer-defined source.
- Rust trait items and concrete impl bindings use `associated-type` symbols. Projections such as `Self::Output` link to the trait declaration. Implementation symbols link to their trait and implementing type when those targets are available. `extensions.rust` preserves blanket and synthetic auto-trait flags and provided method names.
- Rust generic bindings use `lifetime-parameter`, `type-parameter`, and `const-parameter` symbols scoped to their owner. Explicit `'static` and `'_` lifetimes are built-in references to Rust documentation. Lifetime explanations in rustdoc prose stay with the enclosing item.
- On traits and types, `extensions.rust.implementations` lists public trait implementations found in the crate. Each record has a symbol ID in `target`, a display `label` for the opposite side of the implementation, and a `kind` of `direct`, `blanket`, or `auto`. Check that the target is still exported in a filtered model. An implementation can also carry `trait_arguments` and `receiver_arguments` under `extensions.rust`. Each argument has a `kind`, the formal `parameter` name when available, and a type expression in `value`. The impl's own parameters and where predicates live in `signature.generics` and `signature.constraints`.
- For TypeScript interface, namespace, and enum declarations with multiple parts, type expressions link to a primary declaration of each kind. Follow its `merged-declaration` relations to reach the remaining parts and their members.
- Semantics that have no language-neutral equivalent can live under an extractor-owned key in `extensions`.
- Source locations use package-relative paths and one-based lines and columns. Columns follow the source compiler’s coordinate system. A source location can also carry a browser URL.

A consumer can select the exported surface by release. In order of increasing public exposure, the tiers are `internal`, `alpha`, `beta`, and `public`. Full models may include declarations with no public export, for example when an exported function refers to a hidden type. These declarations can be useful for review. Use `graindoc trim` when preparing an artifact for a public site.

`graindoc trim --include-referenced` retains declarations reachable through signatures, inherited views, events, and relations when their release tier allows it. Links to symbols in models outside the input are preserved so consumers can load those models separately.

## Reading examples

Graindoc core parses examples during extraction. Call `grain_core::parse_docs_for_language(markdown, language, shortcuts)` with `"typescript"`, `"rust"`, or `"python"`. Pass `&[]` for shortcuts when the producer has no native Markdown reference names.

- JSDoc `@example` accepts plain JavaScript and an optional `<caption>`. Fenced examples can specify a language such as `tsx`.
- Rustdoc blocks default to Rust. Graindoc hides setup lines prefixed with `# ` and restores escaped `##` for display. The original fence options, such as `no_run`, remain in `attributes.info` when the language was normalized.
- Python supports fenced snippets, interactive `>>>` transcripts, Google-style indented examples, NumPy example headings and reStructuredText literal and code blocks. Prompts and expected output remain visible.

Use Rust's `symbol.documentation.examples()` or `documentationExamples(symbol.documentation)` from `@graindoc/model` to read the public code blocks in document order. Each entry has `code` and an optional `language`. These helpers work on the parsed content tree and return an empty list for older documents without one. They include standalone blocks, including output and shell snippets. The strings are for display and may contain incomplete programs.

Render `documentation.content` directly to retain captions, surrounding prose and links. Example sections use `role` values `example` or `examples`. Code blocks can also appear inline with the rest of the documentation. A `code-block` node carries its language in `attributes.language` and its source in `text` and ordered text children. The model stores a single copy of the parsed blocks in the tree.

## Adding an extractor or resolver

Use the [extension protocol](extensions.md) to ship a language adapter as a separate executable. Rust applications that embed Graindoc can use its native traits.

Implement `grain_core::Extractor` for a language and return an `Extraction` with a `Package` and a `DependencyGraph`. The adapter assigns stable symbol IDs using the package coordinate and canonical path. Use the optional symbol discriminator for overloads or other same-path declarations. Use compiler IDs only during extraction.

Implement `grain_core::PackageResolver` to read package dependencies. Each resolved edge connects the project package, the requested alias, and the exact dependency version. A condition can record a platform or Python marker. Graindoc reports an ambiguous selector when multiple resolved versions remain possible in the selected scope.

The linker, report renderer, model trimmer, and Markdown generator consume the same model regardless of the source language.

### Excerpt utilities

Rust consumers can call `grain_core::parse_excerpt(text, language)` to obtain a `TypeExpression` containing candidate paths and UTF-8 byte spans. For a linked model, use `ReferenceResolver::resolve_excerpt(&origin, &scope, text)` to resolve candidates with Graindoc's existing package and scope lookup. `grain_core::symbols_in_excerpt(&expression)` iterates unique linked symbol IDs in first-occurrence order. For compiler-produced expressions, pass the original expression directly to this iterator.

JavaScript consumers can use `parseExcerpt` and `resolveExcerptReferences` from `@graindoc/model` or the higher-level [crawler excerpt methods](../packages/crawler/README.md#resolve-symbols-in-a-code-excerpt). Ranges are byte offsets into the UTF-8 representation of the original text in both runtimes.
