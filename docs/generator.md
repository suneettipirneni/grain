# Markdown sites

Graindoc's Markdown developer preview publishes a complete static site with a native binary. Building and serving Markdown requires no Node.js, language compiler, package installation, or remote search service. Combine authored pages with TypeScript and Rust references using the [API site guide](generator-api.md).

## Build and preview

From this checkout:

```sh
cargo build --release -p grain-cli
target/release/grain build fixtures/generator/docs -o .grain/example --title Graindoc
target/release/grain dev fixtures/generator/docs --title Graindoc
```

With `graindoc` on your PATH:

```sh
graindoc build docs
graindoc dev docs --port 4173
graindoc check docs
```

The default production output is `dist/docs`. Serve that directory with any static HTTP host supporting directory indexes. Content, navigation, and code examples work without JavaScript. Search and copy buttons are progressively enabled by JavaScript. Search uses bundled files and a browser worker; it never calls a search service. Use HTTP to preview, since browser module and worker policies prevent reliable `file://` use.

`dev` binds to localhost, includes drafts, and uses an isolated `.grain/preview/<content-key>` output. It detects additions, edits, deletions, includes, assets, and inherited configuration changes. Invalid edits show an error over the last successful generation; fixing them restores live reload. It polls every 250 ms and reuses persistent extraction/page results. See [incremental builds](generator-incremental.md) for invalidation, conservative adapter fallbacks, and `--no-cache`.

`check` runs discovery, link validation, and rendering without publishing files. `--json` emits the successful build report with page/asset counts, artifact bytes, stage timings, and tasks. Failures currently use stderr and a nonzero exit code. `--explain` prints task inputs and why they ran or were reused. Reports include rendered/reused pages, extractor runs, and written/reused files.

## Configuration

With no directory argument, Graindoc loads `graindoc.json` from the working directory when present. Use `--config` to select a file explicitly. A site configuration is:

```json
{
  "site": {
    "title": "Project documentation",
    "content": "docs",
    "output": "dist/docs",
    "base": "/manual/",
    "url": "https://example.com"
  }
}
```

`site.url` is an HTTP(S) origin, without credentials, path, query, or fragment. It enables canonical URLs and a sitemap. `site.base` supplies the deployment path; a trailing slash is normalized. Omit `url` for a portable build without canonical tags or sitemap. CLI flags `--title`, `--output`/`-o`, `--base`, and `--url` override settings. Preview always uses its isolated output rather than the production output.

Configuration supports the existing `extends` mechanism. Explicit `content` and `output` paths resolve relative to the file declaring them. Omitted defaults resolve relative to the selected configuration. Unknown site settings fail validation. See the [site configuration schema](generator-site.schema.json) for the `site` object; it is not a schema for the entire API extraction configuration.

## Authoring contract

An optional YAML frontmatter block supports these fields:

| Field | Meaning |
| --- | --- |
| `title` | Page and navigation title; otherwise first H1, then filename |
| `description` | Introductory text, metadata, and search description |
| `id` | Stable document identity; otherwise `page:<relative-source-path>` |
| `slug` | Site-relative route such as `guides/first-request` |
| `order` | Integer navigation order; ties sort by source path |
| `package` | Exact API package coordinate supplying the guide dependency context |
| `draft` | Excluded from production unless `--drafts`; included in preview |

```markdown
---
title: First request
description: Connect and send a request.
slug: guides/first-request
order: 10
---
# First request

See the [configuration guide](../reference/configuration.md#options).
```

`index.md` maps to its containing directory; other `.md` files map to trailing-slash routes. Custom slugs are relative to the site root. Routes, output paths, and document IDs must be unique. Heading anchors retain Unicode; repeated headings gain numeric suffixes. Explicit `{#custom-id}` anchors are supported. The `_grain-` heading prefix and `_grain`/`404` routes are reserved. The first H1 supplies the page title; additional H1s render as H2s.

Markdown supports tables, task lists, strikethrough, footnotes, fenced code, and GFM callouts such as `> [!NOTE]`. Code is highlighted at build time. Unknown languages and blocks over 120 KB render as escaped plain text. No examples execute during generation.

Links resolve from the original source file, including included content. Use relative Markdown paths or content-root paths beginning with `/`; Graindoc rewrites them for the configured deployment base. Published routes are also accepted for root-relative links. Local assets and page fragments are checked. Broken links to missing pages, unpublished drafts, and missing headings fail the build with original file/line diagnostics. External HTTP(S), mail, and telephone links are preserved without online availability checks. Raw HTML is sanitized, has limited formatting support, and is not part of Markdown link validation; use Markdown for reliable links and images.

Include a shared source file on its own line:

```markdown
<!-- grain:include ../_includes/note.md -->
```

Includes stay within the content root, retain original source locations, and reject cycles and nesting beyond 32 files. Directives inside code blocks remain literal. Included files should contain body content, without page frontmatter. Files or directories beginning with `_` are source-only; dotfiles are excluded from discovery. Other non-Markdown files are copied as assets. Content symlinks are rejected. Treat the content folder as the complete set of files intended for publication.

## Output and build contracts

The renderer emits HTML pages, a generated landing page when needed, `404.html`, `_grain/pages.html`, local search data and scripts, theme CSS, a bundled font, copied assets, and an optional sitemap. Large sites use a bounded section navigation rail and a complete page directory. The full search corpus is fetched and indexed lazily in a worker; search sharding is not implemented.

`.grain-build.json` format 2 records page identities, forward/reverse dependencies, and stable source/task fingerprints. Runtime execution reasons are in the CLI report. It is an internal format, separate from the persistent task cache and not a public interchange contract. It includes configuration paths; exclude dotfiles when deploying if those paths are private. `.grain-site.json` tracks generated-file ownership. Output is deterministic for unchanged inputs, settings, and paths; relocated configurations can change metadata.

Publishing validates ownership, stages changed artifacts, and journals replacement with recovery on failure. Initial or entirely replaced generations use directory staging. Concurrent publishers to the same output are locked out. Stale owned files are removed, unrelated files are retained, and manually edited generated files cause a refusal instead of being overwritten. A nonempty destination without a Graindoc manifest is rejected. Output cannot overlap content or be the project directory. The preview server swaps immutable in-memory generations; external servers reading a directory during changed-file publication can briefly see a mixture of generations.

The generator currently has one publication, locale, theme, and content root. API pages and dependency-scoped symbol links are available in M2. Custom templates, MDX, version switching, and translation workflows belong to later milestones in the [plan](generator-plan.md).

## Verification

```sh
cargo test --locked --workspace
cargo build --locked -p grain-cli
node packages/conformance/suite.mjs --profile generator
pnpm --filter @grain/conformance exec playwright install chromium
pnpm --filter @grain/conformance test:browser
cargo build --locked --release -p grain-cli
python3 benchmarks/generator.py --pages 1000 10000 --runs 3
```

Browser checks serve exported files through an ordinary static server. They cover no-JavaScript navigation, local search, keyboard focus restoration, copy fidelity, 404s, 320px layouts, 200% text, runtime errors, and axe WCAG A/AA checks. Markdown screenshots and results go to `.grain/generator-baseline/browser`; mixed-language evidence goes to `.grain/m2-baseline/browser`. Automated accessibility checks supplement visual and keyboard review; they do not establish comprehensive accessibility conformance.
