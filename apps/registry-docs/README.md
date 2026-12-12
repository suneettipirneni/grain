# Grain package API explorer

The explorer is a React and TypeScript app using Next.js. Choose npm, Cargo, or pip to search packages and open API docs. Try `react@latest`, `serde@1.0.230`, or `httpx==0.29.0`. Grain resolves the release, redirects to a versioned URL, and generates documentation on demand. When a package has no usable API artifact, its registry metadata can still be displayed.

Use Node 24, pnpm, Cargo and the Grain CLI. The server needs npm for JavaScript packages, curl for Rust and Python downloads, and Python 3.9+ to parse Python declarations. Use Python 3.13 or newer for modern generic syntax and type parameter defaults. Run these commands from the workspace root.

```sh
cargo build --locked -p grain-cli
pnpm --filter @grain/registry-docs dev --hostname 127.0.0.1 --port 3100
```

Open [the local explorer](http://127.0.0.1:3100). Press **Cmd/Ctrl K** for package search or **/** to find a symbol. Submit a symbol query to search member paths in the current entry point. Hover or focus a dotted type link to preview a declaration. Follow the link to see overloads, parameters, return types, and related symbols. Bookmarks, history, theme, and list or grid preferences stay in this browser.

With the local explorer running, use `node packages/conformance/browser-registry-navigation.mjs` from the workspace root to check symbol navigation, overloads, sidebar state, and the mobile drawer in Playwright. Set `GRAIN_REGISTRY_URL` for a different local port.

## Design system

The explorer uses [Grain UI](../../packages/ui/README.md) for theme tokens, search, filters, badges and other shared controls. Run `pnpm --filter @grain/ui dev` from the workspace root to open its standalone component preview.

## Data and hosting

Search queries go through `/api/search`. npm and crates.io supply live search results. PyPI search matches normalized project name prefixes in a sorted copy of the [Simple Index](https://docs.pypi.org/api/index-api/). The first query fetches the name list, which each server process caches for one hour. The featured Python and Rust lists are curated in `lib/featured.ts`. Refresh the popular npm snapshot and its download trends with `node scripts/catalog.ts` from this directory. Package marks in `public/marks` are from SVGL and Simple Icons.

The Node server calls [Grain's registry adapters](../../docs/registries.md) and stores [fragmented models](../../docs/fragments.md) under `.grain/registry-docs-v1`. It uses npm declarations, compatible hosted rustdoc JSON from docs.rs, or Python source and stubs from verified PyPI wheels. The site never enables Cargo source builds or imports Python packages. Python dependency links open the latest releases of declared packages. They do not describe a locked environment.

A cold request can take several seconds. Concurrent requests for the same release share generation. The cache and concurrency limit are local to a single host, which needs network access and writable storage.

Set `GRAIN_BIN`, `GRAIN_TYPESCRIPT`, `GRAIN_PYTHON`, or `GRAIN_CACHE_DIR` to override paths. `GRAIN_REGISTRY_OFFLINE=1` uses npm's local cache for exact-version extraction and skips optional release metadata. Cargo and PyPI require a previously generated model for offline access. Live search and version resolution require network access.

Set `GRAIN_OUTPUT_DIR` to the absolute path of a generated output directory to serve it at `/api/artifacts`. Point `createGrainClient` at that base URL to browse the output from another app. See the [hosting guide](../../docs/hosting.md) for adapters and client examples.

Run `pnpm typecheck`, `pnpm test`, and `pnpm build` in this directory to validate the app.

## Vercel

The Vercel Git integration builds previews for branches and deploys `main` to [Grain](https://grain-docs-nine.vercel.app) automatically. The [registry docs workflow](../../.github/workflows/registry-docs.yml) checks pull requests without deploying a second copy. Keep source files outside the root directory enabled so the build can read the Rust crates, lockfiles, and local JavaScript packages. The `grain-docs` project uses the Next.js preset with these settings.

| Setting | Value |
| --- | --- |
| Root directory | `apps/registry-docs` |
| Node.js | 24.x |
| Install | `npx --yes pnpm@11.25.0 install --frozen-lockfile` |
| Build | `bash scripts/vercel-build.sh` |

The Linux build stages the release CLI, TypeScript compiler, npm, curl, and Python 3.13 under `.grain-runtime`. Next.js includes those tools in the package and preview functions. The extractor runs with a limited environment and a separate temporary working directory per generation. Models use instance-local temporary storage and may need regeneration after a cold start.

When testing a release, check that a symbol page contains a signature and a hover preview works. A package can return HTTP 200 with only registry metadata if generation failed. Test a package from each ecosystem on the preview and repeat on the production domain after merging.

Run `node packages/conformance/browser-registry-actions.mjs` against the running explorer with React 19.3.1 available. It holds search responses and a signature request to verify that newer queries win, failed pagination can retry, and the original signature remains readable during expansion. Set `GRAIN_REGISTRY_URL` to override the local origin.
