# Graindoc on the Discord.js docs site

The exporter writes the Discord.js website’s existing API reference format from Graindoc v1 models. Each declaration has its own file. Sitemaps, versions, entry points, and dependency lists are separate files. The website patch reads these files from `GRAIN_DOCS_BUCKET_URL` and uses the existing source for files that return 404. Production catalog and search continue to use the website’s existing services.

The preview uses the upstream renderer and tested `discord.js@14.18.0`, `@discordjs/core@2.7.0`, `@discordjs/collection@2.1.1`, and the `discord-api-types@0.38.62` v10 entry point. [Upstream website source](https://github.com/discordjs/discord.js/tree/1b0ed9914f2832c2c31e539136330d59320d316d/apps/website)

## Compare a workspace package

Keep the current `pnpm run docs` job and website unchanged. For a local trial use the Graindoc build that lists `--api-extractor` under `graindoc init --help`. From a Graindoc source checkout with this change, run `cargo build --release --locked -p grain-cli` and `export PATH="$PWD/target/release:$PATH"`. The [migration guide](../../apps/docs/content/docs/migration.mdx#start-from-api-extractor) also shows a manual config for older CLIs.

From a built discord.js checkout, start in `packages/core`. Use the declarations produced by the existing docs job. If those are absent, run `pnpm run build:docs` first.

```sh
graindoc init --api-extractor api-extractor.json --print
graindoc init --api-extractor api-extractor.json
graindoc --show-config
graindoc run --config graindoc.json
graindoc inspect .grain/api.json --symbol Client --json
```

Check that the preview selected `dist-docs/index.d.ts`, `tsconfig.docs.json` and the `discord-api-types` bundle. Compare `Client` signatures and source links with the existing docs. The generated model and fragments live under `.grain/`. Leave `docs/docs.api.json`, the split files and the upload job alone.

For `packages/discord.js`, repeat the two initialization commands in that directory. Expect `typings/index.d.ts` and seven bundles. Add this top-level field to the generated config before running Graindoc to include JavaScript comments and events. Replace the example version with the one in the local manifest.

```json
{
  "doc_parsers": [{
    "builtin": "jsdoc",
    "options": { "package": "npm:discord.js@14.16.3", "source": "src" }
  }]
}
```

The importer reads extraction inputs only. Review compiler and documentation messages separately. The [CI benchmark](../../benchmarks/README.md#discordjs-documentation-ci) treats diagnostics as warnings to compare output, which can differ from a release job's policy. Its [coverage report](../../benchmarks/results/discord-ci.json) lists unresolved paths and file differences. Check event payloads, inherited members, overloads and a few deep links before changing consumers. The exporter below is a separate integration for the website's format.

## Run the preview

From the Graindoc checkout, install the workspace dependencies and build the Graindoc CLI. Generate the package models with the default TypeScript backend.

```sh
pnpm install --frozen-lockfile
cargo build --locked -p grain-cli
export GRAIN_REPO="$PWD"
export GRAIN_PREVIEW="$(mktemp -d)"
mkdir -p "$GRAIN_PREVIEW/models"

target/debug/grain registry npm 'discord.js@14.18.0' -o "$GRAIN_PREVIEW/discord.api.json"
target/debug/grain registry npm '@discordjs/core@2.7.0' -o "$GRAIN_PREVIEW/models/core.api.json"
target/debug/grain registry npm '@discordjs/collection@2.1.1' -o "$GRAIN_PREVIEW/models/collection.api.json"
target/debug/grain registry npm 'discord-api-types@0.38.62' --subpath ./v10 -o "$GRAIN_PREVIEW/models/api-types.api.json"
```

The published `discord.js` release keeps authored comments in its JavaScript sources. Include them to reproduce the benchmarked `Client` page. The extension combines source comments with the compiler’s declaration and event types. This older release reports four kinds of compatibility errors with the current compiler and resolved dependencies. The preview retains those diagnostics as warnings.

```sh
npm pack 'discord.js@14.18.0' --ignore-scripts --pack-destination "$GRAIN_PREVIEW"
tar -xzf "$GRAIN_PREVIEW/discord.js-14.18.0.tgz" -C "$GRAIN_PREVIEW"
node --input-type=module -e '
  const root = process.env.GRAIN_REPO;
  const work = process.env.GRAIN_PREVIEW;
  console.log(JSON.stringify({
    models: ["discord.api.json"],
    doc_parsers: [{
      documentation_only: true,
      command: "node", args: [root + "/examples/extensions/jsdoc/enrich.cjs"], root,
      options: {
        package: "npm:discord.js@14.18.0",
        source: work + "/package/src", typescript: "node_modules/grain-typescript",
      },
    }],
    messages: { compiler: { codes: Object.fromEntries(
      ["ts2305", "ts2344", "ts2417", "ts2559"].map(code => [code, { severity: "warning" }]),
    ) } },
    outputs: { model: { path: "models/discord.api.json" } },
  }));
' > "$GRAIN_PREVIEW/enrich.json"
target/debug/grain run --config "$GRAIN_PREVIEW/enrich.json"
node examples/discordjs/export.mjs "$GRAIN_PREVIEW/bucket" "$GRAIN_PREVIEW"/models/*.api.json
```

Apply the patch in a separate Discord.js checkout and build the website. The placeholder key initializes the local Cloudflare client. The local website reads package version lists from the static bucket.

```sh
git clone https://github.com/discordjs/discord.js.git "$GRAIN_PREVIEW/upstream"
cd "$GRAIN_PREVIEW/upstream"
git checkout 1b0ed9914f2832c2c31e539136330d59320d316d
git apply "$GRAIN_REPO/examples/discordjs/upstream.patch"
git apply "$GRAIN_REPO/examples/discordjs/signature-links.patch"
pnpm install --frozen-lockfile

for package in discord.js core collection; do
  cp "packages/$package/README.md" "$GRAIN_PREVIEW/bucket/$package/home-README.md"
done
export GRAIN_DOCS_BUCKET_URL=http://127.0.0.1:3141
export CF_R2_README_BUCKET_URL="$GRAIN_DOCS_BUCKET_URL"
export CF_D1_DOCS_API_KEY=local NEXT_PUBLIC_LOCAL_DEV=true
pnpm --filter @discordjs/website build:prod
python3 -m http.server 3141 --bind 127.0.0.1 --directory "$GRAIN_PREVIEW/bucket" &
pnpm --filter @discordjs/website preview -p 3140
```

## Performance snapshot

For the controlled benchmark using matched generation inputs and the same local renderer, see [the same-machine results](BENCHMARK.md).

Measured on December 6, 2026. Each row is the median of seven sequential document requests for the same versioned URL. Both deployments returned gzip. The local preview used a Next.js production build and served precomputed artifacts from a local static server. TTFB includes the delivery path, so the live and local timings describe the two deployments. A same-host test is needed to isolate engine latency. Document bytes include rendered HTML and inline data, with content differences between the two builds.

| Page | Live TTFB | Graindoc preview TTFB | Live document | Graindoc document |
| --- | ---: | ---: | ---: | ---: |
| [Client 14.18.0](https://discord.js.org/docs/packages/discord.js/14.18.0/Client:Class) | 746 ms | 37 ms | 62.6 KiB | 52.2 KiB |
| [ApplicationCommandsAPI 2.7.0](https://discord.js.org/docs/packages/core/2.7.0/ApplicationCommandsAPI:Class) | 351 ms | 12 ms | 19.4 KiB | 18.5 KiB |
| [Collection 2.1.1](https://discord.js.org/docs/packages/collection/2.1.1/Collection:Class) | 614 ms | 33 ms | 49.2 KiB | 38.3 KiB |

The migrated pages contained every distinct member and event anchor present on the three live pages. `Client` includes 83 typed events from its listener declarations. Its overload presentation still differs from the live page. Each site reads a split declaration and package navigation data, so the file layout itself gives neither site an inherent page-load advantage.

Repeat the HTTP measurement with `curl --compressed --output /dev/null --write-out '%{http_code} %{time_starttransfer} %{time_total} %{size_download}\n' "$url"`. This measures the document response. Browser asset loading and paint are outside that measurement.

## Native server client

With the upstream patch already applied, apply [the server-client patch](server-site.patch). Bundle the example adapter into the website so it can use the local Graindoc packages before they are published. Run the bundler from the Graindoc checkout.

```sh
cd "$DISCORDJS_CHECKOUT"
git apply "$GRAIN_CHECKOUT/examples/discordjs/server-site.patch"
cd "$GRAIN_CHECKOUT"
pnpm dlx esbuild examples/discordjs/site-client.mjs --bundle --format=esm --platform=neutral \
  --outfile="$DISCORDJS_CHECKOUT/apps/website/src/util/grainAdapter.mjs"
cp examples/discordjs/site-client.d.mts "$DISCORDJS_CHECKOUT/apps/website/src/util/grainAdapter.d.mts"
```

Host the native fragment directory and set `GRAIN_SERVER_URL` to its Graindoc base URL. The example can use Cloudflare Workers and R2. The website loads navigation from package metadata and projects individual declarations when requested. `GRAIN_SOURCE_BASE_URL` optionally links source paths to the source checkout. Set `GRAIN_CACHE_MS` to the maximum age of a server client snapshot. Its default is 30,000 ms, and zero keeps the client request-scoped. [Workers hosting](../../docs/hosting.md#cloudflare-workers-with-r2)

### Prepare published versions for cache-free SSR

For a published docs snapshot, prepare the renderer's JSON files from the same native server client before deploying. The command accepts a native fragment directory or a Graindoc server URL. Pass `--source-base URL` to attach repository source links.

```sh
node examples/discordjs/prepare.mjs ./fragments ./prepared-docs
```

Upload `prepared-docs` to a new versioned origin prefix and set `GRAIN_PROJECTED_DOCS_URL` to that prefix. The website still renders HTML on demand. Each document fetch gets the prepared JSON in one request, including with `GRAIN_CACHE_MS=0`. A missing prepared file falls back to `GRAIN_SERVER_URL` and projects the native fragments on demand. Prepare a fresh prefix for each published snapshot, then switch the URL after upload so readers see a complete set of pages and navigation.

## Release parity

Use the published declarations and the dependency versions from the release lockfile when comparing with a versioned documentation site. For `discord.js@14.18.0`, the linked build used `discord-api-types@0.37.119` with its `./v10` and `./globals` entry points, `@discordjs/builders@1.10.1`, `@discordjs/formatters@0.6.0`, `@discordjs/rest@2.4.3`, `@discordjs/util@1.1.1`, `@discordjs/ws@1.2.1`, and `@discordjs/collection@1.5.3`. Install these versions in a pnpm project and pin them in its overrides. Resolve the project's lockfile with `graindoc resolve pnpm`, then use that graph with `graindoc run` and give each installed declaration package its own TypeScript input. [Release lockfile](https://github.com/discordjs/discord.js/blob/14.18.0/pnpm-lock.yaml) · [Upstream bundled package list](https://github.com/discordjs/discord.js/blob/14.18.0/packages/discord.js/api-extractor.json)

The signature patch turns Graindoc's declaration links into anchors in Shiki's highlighted output. The parity check compares normalized route paths, opens every emitted declaration page, and reports the projected signature links and the artifacts read to build navigation. The linked 14.18.0 build matched all 1,941 live routes, projected 24 additional routes, and contained 2,821 type links across 1,161 declaration signatures. Building its sidebar read eight package indexes and zero declaration chunks.

```sh
curl --fail --silent --show-error \
  'https://discord.js.org/api/docs/sitemap?packageName=discord.js&version=14.18.0' \
  -o upstream-sitemap.json
node examples/discordjs/check-parity.mjs ./fragments discord.js 14.18.0 upstream-sitemap.json
```

For full generation with the [in-process compiler](../../docs/typescript-engine-performance.md#in-process-typescript-extraction), run `benchmark-generation.mjs` with the default build. It uses tsrs and the built-in JSDoc parser. Set `GRAIN_TYPESCRIPT_BACKEND=bridge` for the older compiler and external parser. See the [CI benchmark](../../benchmarks/README.md#discordjs-documentation-ci) for the full upstream package set. The [Discord benchmark](../../benchmarks/README.md#discord-full-generation) compares both compiler paths and verifies the generated declaration and route data.
