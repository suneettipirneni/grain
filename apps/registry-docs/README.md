# Graindoc package API explorer

The explorer is a React and TypeScript app using Next.js. Choose npm, Cargo, or pip to search packages and open API docs. Try `react@19.3.1`, `serde@1.0.230`, or `httpx==0.29.0`. Graindoc resolves the release, redirects to a versioned URL, and generates documentation on demand. When a package has no usable API artifact, its registry metadata can still be displayed.

Use Node 24, pnpm, Cargo and the Graindoc CLI. The server needs pnpm 11 for JavaScript packages, curl for eligible public npm archives and Rust and Python downloads, and Python 3.9+ to parse Python declarations. Use Python 3.13 or newer for modern generic syntax and type parameter defaults. Run these commands from the workspace root.

```sh
cargo build --locked -p grain-cli
pnpm --filter @grain/registry-docs dev --hostname 127.0.0.1 --port 3100
```

Open [the local explorer](http://127.0.0.1:3100). Press **Cmd/Ctrl K** for package search or **/** to find a symbol. Submit a symbol query to search member paths in the current entry point. Hover or focus a dotted type link to preview a declaration. Follow the link to see overloads, parameters, return types, and related symbols. Bookmarks, history, theme, and list or grid preferences stay in this browser.

With the local explorer running, use `node packages/conformance/browser-registry-navigation.mjs` from the workspace root to check symbol navigation, overloads, sidebar state, and the mobile drawer in Playwright. Set `GRAIN_REGISTRY_URL` for a different local port.

## Design system

The explorer uses [Graindoc UI](../../packages/ui/README.md) for theme tokens, search, filters, badges and other shared controls. Run `pnpm --filter @grain/ui dev` from the workspace root to open its standalone component preview.

## Data and hosting

Search queries go through `/api/search`. npm and crates.io supply live search results. PyPI search matches normalized project name prefixes in a sorted copy of the [Simple Index](https://docs.pypi.org/api/index-api/). The first query fetches the name list, which each server process caches for one hour. The featured Python and Rust lists are curated in `lib/featured.ts`. Refresh the popular npm snapshot and its download trends with `node scripts/catalog.ts` from this directory. Package marks in `public/marks` are from SVGL and Simple Icons.

The Node server calls [Graindoc's registry adapters](../../docs/registries.md) and stores [fragmented models](../../docs/fragments.md) under `.grain/registry-docs-v1`. It uses npm declarations, compatible hosted rustdoc JSON from docs.rs, or Python source and stubs from verified PyPI wheels. The site never enables Cargo source builds or imports Python packages. Python dependency links open the latest releases of declared packages. They do not describe a locked environment.

A cold request can take several seconds. Concurrent requests for the same release share generation. The on-disk model cache and concurrency limit are local to a single host, which needs network access and writable storage.

Build the CLI and the site from the same revision. The site uses `--format registry-cache`, which writes one compact package index and shares repeated entry points. A separate cache key keeps older hosts from reading the new format. Offline mode can still read models in the previous layout.

The website keeps a least-recently-used set of parsed package indexes and lazily read chunks. Each process has a 16 MiB encoded data budget and drops idle snapshots after 60 seconds. Parsed objects can take more heap space. The host checks for a changed manifest and reads the dependency graph on every crawler open. The Linux deployment builds the Node-API crawler and selects it for large compact indexes. Small indexes and those dominated by full export objects stay in JavaScript.

When there is no full index, Graindoc can generate just the requested npm subpath if the release advertises a direct declaration target. Conditional selections still use the full model. The entry picker reads sibling routes from the scoped index and builds the list when opened. Hovering or focusing a symbol in the current entry point for 140 ms prefetches the destination unless the browser requests reduced data use.

The registry uses [Graindoc’s React streaming helpers](../../packages/react/README.md#stream-a-custom-declaration-page) to prepare TypeScript syntax highlighting during cold declaration generation. The loading skeleton fades into the reference once per reveal. Reduced motion disables the fade.

On a cold npm visit the generator waits up to 200 ms for the page’s version metadata. If the package appears to ship its own types and has no runtime dependencies, the server passes that metadata to Graindoc’s [verified public archive path](../../docs/registries.md#npm). For every release that needs installation, the local server, production runtime and warmer use pnpm with hard links and disabled lifecycle scripts. Companion declarations such as `@types/react` share the same project and lockfile. Rebuild the CLI alongside the server to support `--public-tarball`.

Set `GRAIN_BIN`, `GRAIN_TYPESCRIPT`, `GRAIN_PYTHON`, or `GRAIN_CACHE_DIR` to override paths. `GRAIN_REGISTRY_OFFLINE=1` uses pnpm's local store and metadata cache for exact-version extraction and skips optional release metadata. Cargo and PyPI require a previously generated model for offline access. Live search and version resolution require network access.

Set `GRAIN_OUTPUT_DIR` to the absolute path of a generated output directory to serve it at `/api/artifacts`. Point `createGrainClient` at that base URL to browse the output from another app. See the [hosting guide](../../docs/hosting.md) for adapters and client examples.

Run `pnpm typecheck`, `pnpm test`, and `pnpm build` in this directory to validate the app.

## Optional native crawler

The default crawler runs in JavaScript. To try the Rust index in the Node server, build a matching Node-API addon on the host and set its absolute path before starting Next. From the workspace root run

```sh
export GRAIN_CRAWLER_NATIVE="$(node packages/crawler/scripts/build-native.mjs)"
pnpm --filter @grain/registry-docs dev --hostname 127.0.0.1 --port 3100
```

The path must point to a trusted local binary built for the server OS and architecture. An invalid configured path fails when a package is opened. Unset the variable and restart to return to JavaScript. Both implementations use the same disk cache. The addon is useful for opening a large existing model in a fresh server process. Fresh downloads and TypeScript extraction still dominate the first visit to an uncached release. See the [paired measurements](../../benchmarks/README.md#in-process-rust-crawler).

## Vercel

The Vercel Git integration builds previews for branches and deploys `main` to [Graindoc](https://graindoc.dev) automatically. The [registry docs workflow](../../.github/workflows/registry-docs.yml) checks pull requests without deploying a second copy. Keep source files outside the root directory enabled so the build can read the Rust crates, lockfiles, and local JavaScript packages. The `grain-docs` project uses the Next.js preset with these settings.

| Setting | Value |
| --- | --- |
| Root directory | `apps/registry-docs` |
| Node.js | 24.x |
| Install | `npx --yes pnpm@11.25.0 install --frozen-lockfile` |
| Build | `bash scripts/vercel-build.sh` |

The Linux build stages the release CLI with the in-process tsrs compiler, pnpm, curl, and Python 3.13 under `.grain-runtime`. Next.js includes those tools in the package and preview functions. The extractor runs with a limited environment and a separate temporary working directory per generation. The build also generates the catalog versions of Next.js, React, discord.js and date-fns plus discord-api-types and Prisma 8.0.0-rc.45. It checks the `NextConfig`, `useState`, `Client`, `format`, v10 `RESTPutAPIApplicationCommandsResult` and `prisma/config`’s `definePrismaConfig` signatures and bundles compressed indexes and declaration chunks with both functions. Those exact releases can open on a cold instance without installation or extraction. Setting `GRAIN_CACHE_DIR` bypasses the bundled references.

Prisma's CLI has no root declaration in 8.0.0-rc.45. Open [definePrismaConfig](https://graindoc.dev/npm/prisma/8.0.0-rc.45?entry=.%2Fconfig&symbol=definePrismaConfig) through the `./config` entry. Generating the bundled release at build time keeps this install off the request path.

Other releases use instance-local temporary storage and may need regeneration after a cold start. The site omits optional binaries for Next.js and Prisma to stay within the temporary storage budget. Other packages retain optional dependencies because they may provide declarations.

When testing a release, check that a symbol page contains a signature and a hover preview works. A package can return HTTP 200 with only registry metadata if generation failed. Test a package from each ecosystem on the preview and repeat on the production domain after merging.

Run `node packages/conformance/browser-registry-actions.mjs` against the running explorer with React 19.3.1 available. It holds search responses and a signature request to verify that newer queries win, failed pagination can retry, and the original signature remains readable during expansion. Set `GRAIN_REGISTRY_URL` to override the local origin.

### Versioned page caching

Unversioned lookups and tags go through `/open` and redirect to an explicit release. Registry lookups revalidate after five minutes. Next prerenders the bundled release shells and builds other shells on demand. It caches the rendered API for each exact release and normalized selection using the `max` cache lifetime (30 days before background revalidation, one year before expiry). Search queries and failed generation bypass this long-lived cache. Successful declaration previews can also be shared by the CDN for 30 days. The remote cache uses the hosting platform’s cache handler. Local Next servers use an in-memory cache by default.

### Shared registry artifacts

For deployments with ephemeral disks, set both server-only variables below to share generated models across instances and builds.

| Variable | Purpose |
| --- | --- |
| `GRAIN_ARTIFACT_URL` | Base HTTPS URL of a trusted, private object endpoint. Loopback HTTP at `127.0.0.1` is supported for tests. |
| `GRAIN_ARTIFACT_TOKEN` | Shared bearer credential for that endpoint. Graindoc also uses it to authenticate the contents of each object against its key. |

The endpoint must accept binary `PUT` and `GET` requests at `<base>/v1/<sha256>`, return 404 for misses and replace objects atomically. It must preserve the exact request bytes. The key includes the extractor cache revision, registry, package, exact version and subpath. Rotate the namespace when changing extractor settings or credentials. An object holds the manifest, index, chunks and graph in one compressed snapshot. The limits are 4,096 files, 64 MiB unpacked and 16 MiB compressed. Use a dedicated namespace with an expiry policy to bound storage.

A local miss checks the store before compiling. Missing, invalid and unavailable objects fall back to local generation. Page and preview requests publish after the response. Offline mode bypasses remote reads and writes. Concurrent requests within a process share work. Two isolated hosts can both generate on a simultaneous miss.

To warm new releases, configure the same URL as a GitHub Actions repository variable and the token as a repository secret. The optional `Warm registry artifacts` workflow checks public npm release tags every four hours on main. It restores existing objects and generates missing versions of the five bundled packages. Run `node scripts/warm-releases.mjs` here to exercise the job with a local CLI and the same environment. The workflow stays disabled without the URL.

With a production build running, use `node packages/conformance/browser-registry-performance.mjs` from the workspace root to check a large entry picker, conditional navigation, intent prefetching and mobile signature rendering.
