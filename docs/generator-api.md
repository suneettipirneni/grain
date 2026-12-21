# Guides and API references

Graindoc publishes Markdown guides, TypeScript declarations, and Rust APIs in one static site. Package overviews and declaration pages share navigation, local search, base paths, and the Markdown theme. Signatures retain compiler-provided symbol links and exact source text, including Unicode. Overloads receive distinct routes; re-export aliases lead to the original declaration.

## Try the mixed-language example

```sh
cargo build --release --locked -p grain-cli
# Import the checked-in model: no Node or source-language compiler is invoked.
target/release/grain build --config fixtures/generator-api/imported.json
# Preview guides and API pages together.
target/release/grain dev --config fixtures/generator-api/imported.json --port 4173
# Extract current TypeScript and Rust sources, then publish.
target/release/grain build --config fixtures/generator-api/graindoc.json
```

Open `http://127.0.0.1:4173/manual/` for preview. The example has two guides and 109 API pages, including Rust compiler-generated implementation declarations. Its source links use illustrative `example.com` URLs; replace these with your repository URL templates.

## Configure inputs

The existing [API configuration](configuration.md) applies to site commands. Add `site` to a configuration with `input`, `inputs`, or `models`:

```json
{
  "site": {
    "title": "SDK documentation",
    "content": "docs",
    "output": "dist/docs",
    "api": {
      "minimum": "public",
      "package": "npm:@acme/sdk@1.0.0",
      "source_urls": {
        "npm:@acme/sdk@1.0.0": "https://github.com/acme/sdk/blob/v1.0.0/{path}#L{line}"
      }
    }
  },
  "inputs": [
    { "language": "typescript", "manifest": "typescript/package.json" },
    { "language": "rust", "manifest": "rust/Cargo.toml" }
  ]
}
```

Input paths resolve relative to their declaring configuration, including inherited configurations. Source builds use the existing adapters and require their toolchains and dependencies. A missing toolchain fails with an extraction error and explains the imported-model alternative.

For compiler-free publication, replace `inputs` with `"models": ["sdk.api.json"]` and optionally `"graphs": ["dependencies.json"]`. Models are linked again before rendering. Preserve dependency graphs and configured cross-ecosystem `scopes` when references rely on dependency selection. Models must use the supported Graindoc format and have unique package and symbol identities. A content directory is required but may be empty for an API-only site.

`site.api.minimum` accepts `internal`, `alpha`, `beta`, or `public` (default). Hidden declarations and private remarks are excluded. Supporting types required by published declarations are retained by the existing trimmer. `source_urls` maps exact package coordinates to HTTP(S) templates containing `{path}` and optionally `{line}`. Without a template, pages show source file and line as text.

## Link guides to declarations

Use an API destination or a prose directive:

```markdown
---
package: npm:@acme/sdk@1.0.0
---
# Getting started

Use {@link Request | a request} with {@linkcode send}.
See [the string overload](api:npm:@acme/sdk@1.0.0#(parse:2)).
See {@link cargo:acme-core@1.0.0#Client::new | the Rust constructor}.
```

`package` in frontmatter sets the guide's dependency context; `site.api.package` supplies its default. An unqualified reference needs that context when multiple packages are loaded. Explicit package selectors without context must identify exactly one loaded package. Dependency-scoped references use the shared API resolver: a missing dependency version does not silently fall back to a different loaded version. Overloaded names must select an overload when ambiguous.

`{@link ...}`, `{@linkcode ...}`, and `{@linkplain ...}` work in prose. Inline code and fenced examples preserve them literally. Use inline code when documenting the directive syntax. Normal Markdown links remain preferable when labels contain Markdown formatting.

Existing `symbol_links` URL overrides apply to guide references and API references. Local override destinations are checked against published pages and headings. External links are not fetched or checked for availability.

## Link declarations to guides

Use a content-root Markdown destination in API documentation:

```ts
/** Read the [usage guide](/guides/start.md#usage). */
export interface Request { path: string }
```

```rust
/// Read the [usage guide](/guides/start.md#usage).
pub struct Request;
```

Graindoc validates the target and rewrites it with `site.base`. API documentation paths resolve from the content root. Broken authored API references report the original guide or included file and line. Broken API-to-guide links report the declaration's source file and line; this is not yet an exact comment-token location. Existing API linker diagnostics are preserved, and diagnostics configured as errors stop publication.

## Published behavior and current limits

Declaration pages include linked signatures, type parameters and bounds, parameters, returns, documentation sections, examples, export aliases, release/deprecation information, inherited members, and adapter-provided relationships. Rust traits and implementations remain navigable. Search includes package and declaration kind, overload labels, and aliases. The navigation rail shows package roots and nearby declarations; the page directory and search cover all published pages.

Routes include exact package identity and stable symbol hashes. `_grain/api-routes.json` exposes the current mapping for tooling; it is an internal artifact, not a versioned interchange contract. Public guide routes cannot collide with API routes.

Preview watches configured source trees and imported artifacts. Additions, removals, failed builds, and recovery update the same site; a failure keeps the last successful generation visible. M3 reuses built-in extraction for guide-only edits and watches discovered compiler/dependency inputs. Cases with undeclared effects rerun conservatively; see [incremental builds](generator-incremental.md).

Code highlighting is lexical; TypeScript declarations currently use the bundled JavaScript grammar, while symbol links come from TypeScript semantics. API documentation raw HTML is escaped. API images support external HTTP(S) URLs; repository-relative API image assets are not automatically copied. Ordinary Markdown assets continue to work. Version switching, locale workflows, executable examples, MDX, and a public artifact envelope remain later milestones.

See [M2 verification](generator-m2.md) and the [Markdown guide](generator.md) for publication ownership, hosting, and authoring details.
