# Graindoc

Graindoc extracts a package’s exported API into a versioned, language-neutral JSON model. A model contains declarations, signatures, public export paths, release tiers, source locations, documentation, diagnostics, and links. Link models from multiple ecosystems before passing them to a documentation site, a Markdown generator, or an API review job.

Use the web framework of your choice for rendering, routing, and static generation. Graindoc's active focus is extraction, dependency resolution, linking, and efficient delivery of the API model. See [engine performance](docs/engine-performance.md) for measured behavior and optimization priorities.

The workspace has a virtual Cargo root. The model, linker, package-manager adapters, and language adapters are Rust crates. The TypeScript adapter uses tsrs in-process by default. Native extraction includes declaration rollups and reusable sessions. An explicit JavaScript compiler installation selects the Node bridge. pnpm and Turborepo coordinate the Rust build and the JavaScript consumer packages.

[Read the Graindoc handbook](https://handbook.graindoc.dev) for [self-hosting](https://handbook.graindoc.dev/hosting), [Vite, React Router and Hono](examples/vite-hono), [polyglot workspaces](examples/polyglot), [continuous delivery](https://handbook.graindoc.dev/releases), and the [SDK reference](https://handbook.graindoc.dev/api). The [handbook source](apps/docs) uses Fumadocs and Graindoc UI.

## Getting started

To try the SDK from this checkout, use Node 24, pnpm 11.25.0 and stable Rust with edition 2024 support. These commands build the CLI, check the SDK and generate a browser-ready dataset from a saved model.

```sh
pnpm install --frozen-lockfile
pnpm check:sdk
pnpm graindoc -c apps/docs/graindoc.json --filter sample
pnpm graindoc inspect apps/docs/public/sample --symbol findBook
```

The last command prints both signatures and their overload numbers. Use `--overload 2` to pick the ISBN version in the React example below.

The dataset starts at `apps/docs/public/sample/manifest.json`. Run `pnpm dev:docs` and open `/react-client` to try the picker. The script builds the Fumadocs adapter first. For other surfaces, use `pnpm dev:registry` or `pnpm dev:ui`.

### Read an export in React 19

With the workspace [React package](packages/react/README.md), wrap the reader in a provider and give it the URL of the directory containing the manifest.

```tsx
import { GrainProvider, useApiDeclaration } from "@graindoc/react";

function Signature() {
  const book = useApiDeclaration("npm:@example/catalog@1.0.0", ["findBook"], { overload: 2 });
  return <pre>{book?.signature.text ?? "Missing declaration"}</pre>;
}

export function Reader() {
  return (
    <GrainProvider baseUrl="/sample" fallback="Loading…">
      <Signature />
    </GrainProvider>
  );
}
```

For a route loader or server, call [`await client.openDeclaration(id, path, options)`](packages/client/README.md). Use an absolute URL on the server. For JSON already in memory, use [the local hooks](packages/react/README.md#models-already-in-memory).

### Get autocomplete for packages and symbols

Run `pnpm graindoc typegen apps/docs/public/sample -o grain.gen.ts` from this checkout. In an app, use `graindoc typegen dist/api -o src/grain.gen.ts` or set [outputs.types](docs/configuration.md#package-and-symbol-autocomplete).

```tsx
import { createApiHooks } from "@graindoc/react";
import { catalog } from "./grain.gen";

const { useApiDeclaration } = createApiHooks(catalog);
function Title() {
  const title = useApiDeclaration("@example/catalog", "Book.title");
  return <pre>{title?.signature.text}</pre>;
}
```

The hooks use the same provider and Suspense boundaries. Use [bindCatalog](packages/client/README.md#typed-catalogs) for a typed browser or server client.

### Check the whole workspace

Use [@graindoc/wasm](packages/wasm) to [generate documentation in a browser worker](https://handbook.graindoc.dev/wasm) from local TypeScript declarations. Use [@graindoc/npm](packages/npm) to query npm releases with AQL and save them in an existing SQLite database.

Install the matching nightly for Rust extraction. Full conformance also uses npm, pnpm, Python 3.9+ and uv on your PATH. The suite builds the Rust workspace itself. Use `pnpm build` separately for production app builds.

```sh
rustup target add wasm32-wasip1
rustup toolchain install nightly-2026-08-21
pnpm conformance
```

## Run a project

Run `graindoc init` in a package to create `graindoc.json` with public fragments under `dist/api`. Use `graindoc init --print` to preview or `graindoc --show-config` to inspect the merged settings. See [project setup](docs/configuration.md) for language selection and editor completions.

After generation, run `graindoc inspect` to list package coordinates, then `graindoc inspect --package NAME` to list export paths. Add `--json` for use in scripts.

You can also write `graindoc.json` yourself. For a TypeScript package that declares its entry point in `package.json`, start with this file.

```json
{
  "input": { "language": "typescript", "manifest": "./package.json" },
  "outputs": {
    "model": { "path": "./dist/api.json", "minimum": "public" },
    "markdown": { "path": "./dist/reference" }
  }
}
```

Run `graindoc` from the project root or a subdirectory after building the declarations. Graindoc finds the nearest `graindoc.json`, links the API, and writes both outputs relative to the config file. Use `graindoc --config path/to/other.json` to select another project. See [project configuration](docs/configuration.md) for workspaces, mixed languages, inheritance, and API reports.

To try a [working example](examples/extensions/python/graindoc.json) from this checkout with Python 3 installed, run the following commands.

```sh
cd examples/extensions/python
cargo run -p grain-cli
```

## Individual commands

Extract Rust with the feature set your users build against. The default is the package’s default features.

Rust extraction reuses compiler artifacts in Cargo's target directory under `grain-rustdoc`. Cargo tracks compiler input changes; use `--fresh` for an isolated compiler build.

```sh
cargo run -p grain-cli -- extract --manifest-path path/to/Cargo.toml \
  --features feature_name --graph .grain/cargo.json -o .grain/rust.api.json
```

Extract TypeScript from the declaration entry point selected by the package’s `types` or `typings` field. The default build uses Rust 1.100 and tsrs for one-shot extraction. Use `--typescript` to select a compiler installation or `GRAIN_TYPESCRIPT_BACKEND=bridge` to use the Node bridge. The workspace pins TypeScript 7.1.2 as `grain-typescript` for bridge operations.

```sh
cargo run -p grain-cli -- extract-typescript --manifest path/to/package.json \
  -o .grain/typescript.api.json
```

For repeated extraction in an editor or build service, embed a caller-owned
[`TypeScriptSession`](docs/typescript-incremental.md). It verifies inputs before
reusing an unchanged result and retains the compiler process between requests.

Extract Python from a file, package directory, or wheel with Python 3.9 or newer. Set `GRAIN_PYTHON` to an interpreter that supports the project's syntax. Graindoc reads annotations, type stubs, and docstrings without importing the package.

```sh
cargo run -p grain-cli -- extract-python ./src --name my-package --version 1.0 \
  -o .grain/python.api.json
```

Use a resolver to read the actual dependency tree, then link the package models. The `--scope` flag tells Graindoc which companion project supplies a foreign ecosystem’s dependencies.

```sh
cargo run -p grain-cli -- resolve npm path/to/project -o .grain/npm.json
cargo run -p grain-cli -- link .grain/rust.api.json .grain/typescript.api.json \
  --graph .grain/npm.json \
  --scope 'cargo:my-crate@1.2.0=npm:frontend@1.0.0' \
  -o .grain/site.api.json
```

A documentation link can use a package manager to select the version, as in `{@link npm:@my-org/ui#Button | the Button class}`. An exact version can be included explicitly, as in `{@link cargo:my-crate@1.2.0#Client::new}`. A package-only link leaves the symbol path empty after `#`. Rust links produced by rustdoc also retain the compiler’s target.

## Hosted packages

Use `graindoc registry npm 'zod@4.1.12'`, `graindoc registry cargo semver`, or `graindoc registry pip 'httpx==0.29.0'` to extract a published package. Each adapter can write the portable JSON model or render documentation pages directly. See the [registry guide](docs/registries.md) for declaration subpaths, hosted Rust builds, and Python type stubs.

## Language extensions

Use `graindoc` with an external extractor to add a language without rebuilding Graindoc. Extensions can return packages and dependency graphs to the same linker, reports, and documentation tools used by the built-in adapters. The [extension guide](docs/extensions.md) covers the protocol and includes a runnable Python example.

JavaScript and Rust parsers can add project-specific documentation and events before Graindoc links and renders the model. See [custom documentation parsers](docs/doc-parsers.md).

## Monorepos

For independent package builds, put `{ "projects": ["packages/*"] }` in the root `graindoc.json` and a `graindoc.json` in each participating package. Run `graindoc` at the root to build them all, `graindoc --list` to see the selected configs, or `graindoc --filter ui` to run just the UI package. Inside a package, `graindoc` runs its local config. See [shared settings and package overrides](docs/configuration.md#multiple-projects).

For one linked API reference across packages, set `input.language` to [`typescript-workspace`](docs/configuration.md#javascript-workspaces) to discover packages through npm or pnpm and use its lockfile. Use `inputs` for individually configured packages or mixed-language projects.

## Consumers and outputs

The [format guide](docs/format.md) describes the JSON contract. Consumers can import the [JSON Schema](packages/model/schema-v1.json) or use the JavaScript packages for typed access and navigation.

- [@graindoc/model](packages/model/README.md) parses JSON or a decoded object and validates the format version and document shape.
- [@graindoc/crawler](packages/crawler/README.md) walks exports, finds children and aliases, resolves cross-package links, and filters by release tier.
- [@graindoc/fumadocs](packages/fumadocs/README.md) adds searchable API pages to a Fumadocs site and provides links, signatures, and summaries for hand-written MDX guides.
- [@graindoc/react](packages/react/README.md) connects your documentation components to a Graindoc server and supplies Suspense-ready hooks for navigation, linked signatures, and structured documentation.
- `graindoc trim` produces a release-filtered model for distribution. `--include-referenced` includes otherwise unexported dependencies of retained signatures.
- [Fragmented output](docs/fragments.md) provides a package index for navigation and declaration chunks for on-demand loading.
- [Hosted output](docs/hosting.md) includes adapters for Next.js, TanStack Start, Hono, and Axum, plus clients that discover fragments automatically.
- The [Next.js package explorer](apps/registry-docs/README.md) generates versioned API pages for npm, crates.io, and PyPI as readers open packages and follow dependency links.
- `graindoc markdown` generates linked Markdown pages from one model or a directory of models. It includes an index and filters exports by release tier.
- `graindoc yaml` generates DocFX Universal Reference files and a navigation file.
- `graindoc report` writes a package API report. Supply `--baseline` to check an approved file or add `--update` to replace it. Use `--output` to retain a separate candidate when a check fails.
- `graindoc rollup` flattens TypeScript declarations. Use `--minimum public`, `beta`, `alpha`, or `internal` to select the release surface, `--bundle @scope/*` to include selected dependency declarations, and `--omit-trimming-comments` to omit release exclusion comments.

## Experimental site consumer

The optional [Markdown generator](docs/generator.md) consumes the same engine. It supports [mixed-language API pages](docs/generator-api.md) and [incremental publication](docs/generator-incremental.md). Its existing implementation is retained as an experiment; further static-site features are outside the current engine focus.

## Package releases

Include a [changeset](.changeset/README.md) with user-facing changes. After a merge to `main`, GitHub Actions versions the affected packages, publishes to crates.io and npm, and creates a GitHub Release for each version. Install the `graindoc` executable with `cargo install grain-cli --locked` or run `npx @graindoc/cli --help`. The npm launcher selects a native build for Linux, macOS or Windows on x64 or ARM64.

## Conformance

Already using API Extractor? [Preview your current inputs in Graindoc](apps/docs/content/docs/migration.mdx#start-from-api-extractor) or [try the discord.js workflow](examples/discordjs/README.md#compare-a-workspace-package).

`pnpm conformance -- --profile api-extractor` exercises the API Extractor profile. Run `pnpm conformance` for all profiles. Each entry stays in the denominator and receives credit only when its executable check passes.

The [conformance guide](packages/conformance/README.md) describes the catalog, JSON output, and CI thresholds. The catalog uses Microsoft’s [API Extractor overview](https://api-extractor.com/pages/overview/intro/) and [configuration reference](https://api-extractor.com/pages/configs/api-extractor_json/) as its baseline. See the [fidelity comparison](docs/fidelity.md) for examples drawn from the Discord.js, Sphinx, and rustdoc reference sites.

## Query saved releases

Start with the [local database guide](apps/docs/content/docs/local-database.mdx) or the [browser playground](apps/playground/README.md). The [product roadmap](docs/product-roadmap.md) describes the current implementation, production migration checks and remaining work.
