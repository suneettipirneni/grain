# Discord.js same-machine benchmark

For the latest complete rerun with matched shared caches enabled and disabled, see [the full cache comparison](FULL-BENCHMARK.md). It includes fresh generation, SSR, Chrome navigation, offered load, expiry checks and raw samples.

Measured December 6, 2026 on ARM64 macOS with Node 24.22.3. Both generators read the same Discord.js checkout, declarations, JavaScript sources, TypeScript configuration, and locked dependencies. The upstream generator was Discord.js’s API Extractor fork with TypeScript 6.0.3, plus its JSDoc and split-documentation stages. Graindoc used its optimized Rust build, TypeScript Go 7.1.1-rc, the JSDoc parser, and native fragment output. [Discord.js source at the tested revision](https://github.com/discordjs/discord.js/tree/1b0ed9914f2832c2c31e539136330d59320d316d)

## Generation

Median of five runs after one warmup. Runs alternated order. Every run wrote a fresh output. Dependency installation and the shared build of dependency declarations were outside the timing.

| Pipeline | Median generation time |
| --- | ---: |
| Upstream JSDoc, extraction, and split | 8.54 s |
| Graindoc extraction, JSDoc, linking, and fragments | **2.97 s** |

Graindoc used **65% less wall time**. Before buffering the documentation-parser request, it took 24.16 s. A diagnostic run showed about 21 s of system CPU time while the TypeScript bridge and JSDoc processes took about 2.5 s combined. Buffering the model serialization removed most of the system-call overhead.

## Page loading

Both paths used the same Next.js production build and a local workerd/R2 backend. The website’s upstream path read the original split JSON. The Graindoc path used the server client against the native fragment manifest, package metadata, and declaration chunks. Browser timings are the median of seven full document loads in a same-origin iframe after one warmup. Gzip sizes were measured separately with curl.

| Page | Upstream load | Graindoc, request cache only | Graindoc, warm server cache | Gzip upstream → Graindoc |
| --- | ---: | ---: | ---: | ---: |
| Client | 91.8 ms | 214.5 ms | **75.6 ms** | 55.8 → 50.7 KiB |
| Message | 83.7 ms | 185.3 ms | **55.4 ms** | 39.8 → 32.8 KiB |
| Guild | 92.4 ms | 192.7 ms | **59.6 ms** | 55.6 → 44.8 KiB |

Graindoc’s warm path cleared the load event **18–36% sooner** than the upstream path with its stock fetch policy. The uncached path spent more time loading and decoding the package index and declaration chunks. The warm integration retains a client snapshot for 30 seconds and caches up to 128 projected pages in that snapshot. The benchmark measures browser document loads with a warm browser asset cache. It does not measure paint or compare production CDN deployments.

All three pages retained the distinct member and event anchors rendered by upstream, with two additional anchors on Graindoc’s `Client` page. The renderers use different documentation data and may present individual overloads differently.

### Cache-free SSR for published versions

The prepared mode runs the Discord.js projection from the native Graindoc server client at publish time. At request time, Next.js reads each prepared JSON document directly and renders HTML on demand. The comparison used one Next.js 16.4.6 build, the same Discord.js 14.16.3 inputs, and the same local workerd/R2 instance. All paths fetched with `no-store`. The Graindoc server snapshot and Cloudflare fragment cache were disabled. [Preparation and hosting](README.md#prepare-published-versions-for-cache-free-ssr)

| Page | HTTP TTFB, upstream / native Graindoc / prepared Graindoc | Chrome load, upstream / native Graindoc / prepared Graindoc |
| --- | ---: | ---: |
| Client | 43.9 / 78.5 / **35.0 ms** | 201.3 / 224.7 / **184.6 ms** |
| Message | 38.2 / 62.8 / **19.1 ms** | 182.5 / 190.8 / **173.0 ms** |
| Guild | 50.5 / 73.8 / **25.2 ms** | 203.1 / 207.6 / **179.1 ms** |

HTTP timings are medians of 21 measured requests per variant after five warmup rounds. Chrome timings are medians of nine measured full navigations per variant after four warmup rounds, with a separate browser context for each origin and rotating request order. Prepared and native Graindoc rendered the same member and event anchors and produced the same compressed document sizes on these pages. Prepared output adds 16.2 MB of JSON across 2,533 files for this snapshot. A local preparation run took 1.08 seconds. Routes served through the native fallback still pay the fragment loading and projection costs shown in the table.

A follow-up overlaps native chunk reads with index loading. See [the native fallback comparison](NATIVE-PERFORMANCE.md) for updated SSR and load results, plus experiments that isolate transfer and index costs.

### Compact index and cold SSR

A follow-up ran the same Discord.js declarations and Next.js renderer against the same local workerd/R2 fixture. The servers were warmed up, with `GRAIN_CACHE_MS=0` so each page request opened its data independently. The table shows median document TTFB over 11 requests per variant, rotating the request order.

| Page | Previous Graindoc | Updated client, legacy index | Updated client, compact index |
| --- | ---: | ---: | ---: |
| Client | 171.4 ms | 128.5 ms | **89.9 ms** |
| Message | 144.6 ms | 106.8 ms | **70.3 ms** |
| Guild | 159.7 ms | 119.4 ms | **78.7 ms** |

The new path cut cold SSR TTFB by **48–51%**. It returned the same declaration data and rendered the same distinct member and event anchors. The Discord.js package index shrank from **5.68 MB to 1.82 MB** as JSON and from **383 KB to 249 KB** with gzip. The generator keeps the legacy index next to the smaller artifact for older clients. Both use the same declaration chunks. These are HTTP document timings and are separate from the browser load timings above.

### Declaration chunk layout

Graindoc regrouped the same 10,567 declarations from fixed groups of 32 into chunks organized by declaration and its members. The table replays the declaration reads for 2,529 exported routes using the generated files. It counts each chunk once per route and excludes the package index. Gzip sizes are the sum of individually compressed files.

| Declaration chunk metric | Groups of 32 | Grouped with members |
| --- | ---: | ---: |
| Median raw bytes per route | 69,880 | **31,401** |
| 95th percentile raw bytes per route | 344,496 | **98,015** |
| Median gzip bytes per route | 5,347 | **3,203** |
| Number of chunks | 331 | 642 |
| Full chunk set, gzip | 1.76 MB | 2.01 MB |

The median route read **55% fewer raw bytes** and **40% fewer gzip bytes**. The total raw chunk size held at 24.34 MB, and the compact package index grew by 13.5 KB.

An SSR comparison used the same renderer, compact index format, and local workerd/R2 fixture for both layouts. With the shared cache off, median TTFB over 11 requests per page was 83.9 → 85.0 ms for `Client`, 71.4 → 69.2 ms for `Message`, and 78.2 → 78.8 ms for `Guild`. The rendered member and event anchors matched. Loopback SSR timings were within 2.2 ms despite fewer chunk reads on each page.

### Faster validation and decoding

The model reader now reuses field validators, decodes compact paths in one pass, and allocates fewer temporary objects. The crawler builds symbol maps directly and only tracks ancestry when a symbol has a parent. On the same in-memory Discord.js artifacts, median compact index decoding fell from **4.54 ms to 1.52 ms**, excluding JSON parsing. Validation for the selected class chunks fell from **1.97 ms to 0.68 ms**.

Both SSR variants used the same compact index and declaration chunks from the same local workerd/R2 fixture. The shared server cache was off. The table shows median times from 25 requests per variant after warmup, alternating request order. The member and event anchors matched on all three pages.

| Page | TTFB before → after | HTTP document time before → after |
| --- | ---: | ---: |
| Client | 82.0 → **76.3 ms** | 86.4 → **80.3 ms** |
| Message | 67.1 → **62.0 ms** | 69.6 → **64.4 ms** |
| Guild | 75.6 → **71.9 ms** | 79.0 → **75.3 ms** |

### Cloudflare fragment cache

With the Cloudflare Cache API warmed in local workerd, the Discord.js client made one R2 read per route for the manifest. It previously made five for `Client`, four for `Message`, and six for `Guild`. The generated page data matched. Across 35 requests per variant, median data preparation times stayed within 1.9 ms. This fixture measures R2 calls and local data preparation without crossing Cloudflare's production network.

## Incremental publishing

Publishing the deterministic computed-member naming fix to local workerd/R2 reused 305 of 332 stored fragments. The client sent 26 chunk files and a patch that rebuilt one package index on the server. The JSON request was 4.12 MB, and the full snapshot contained 30.02 MB of raw fragment files. Repeating the publish uploaded zero fragments. Two independent generations with the naming fix also produced byte-identical manifests.

Adding one property to `APIActionRowComponent` would replace 331 chunks with the fixed groups of 32. With the new layout, publishing to local workerd/R2 uploaded **one declaration chunk and both package indexes**. The index rows also changed, bringing the JSON request to 8.30 MB. Repeating the publish uploaded zero fragments.

## Vercel production comparison

On December 6, 2026, the isolated benchmark project deployed both engines in one Next.js 16.4.6 production build on Vercel. The docs rendered on demand in `iad1`. Both engines read precompressed artifacts from the same Vercel static origin. Graindoc used its 30-second server snapshot cache. [Production benchmark site](https://discordjs-grain-benchmark.vercel.app/docs/packages/discord.js/14.18.0/Client:Class) · [Deployment record](https://vercel.com/suneet-tipirnenis-projects/discordjs-grain-benchmark/AQM4A5XGG3de3Xh87Luksj8rTZRT)

The controlled comparison uses the same Discord.js 14.16.3 source and renderer for both engines. Graindoc served 2,511 sidebar entries and upstream served 2,519. The public comparison uses the versioned 14.18.0 pages on both deployments. The public site uses its own data delivery and caching configuration and returned 1,941 sidebar entries. This Graindoc build returned 691 for that version.

| Page | Same-build HTTP TTFB, upstream → Graindoc | Same-build browser load, upstream → Graindoc | Public HTTP TTFB, live → Graindoc | Public browser load, live → Graindoc |
| --- | ---: | ---: | ---: | ---: |
| Client | 308.1 → **264.6 ms** | 366.1 → **255.7 ms** | 521.9 → **217.1 ms** | 651.1 → **313.3 ms** |
| Message | 291.9 → **193.7 ms** | 411.0 → **243.5 ms** | 426.7 → **195.2 ms** | 478.1 → **184.7 ms** |
| Guild | 333.8 → **205.7 ms** | 495.1 → **271.6 ms** | 572.7 → **211.8 ms** | 532.2 → **251.8 ms** |

HTTP timings are medians of 15 requests per controlled variant and 11 per live variant. Browser timings are medians of five Chrome navigations to the load event per variant, with separate warm browser contexts. Both tests alternated request order after two warmup rounds. All six pairs had matching member and event anchors, with two additional event anchors on Graindoc's `Client` pages. Browser load measures the document and its assets through the load event. Client-side sidebar queries can finish after that event.

For the controlled upstream path, send `x-grain-benchmark-engine: upstream` with requests to the 14.16.3 pages on the benchmark host.

## Reproduce generation

Use an isolated copy of the Discord.js monorepo at the revision above. Install its locked dependencies and build the tools and shared declarations. From the Graindoc workspace, build the optimized CLI and run the benchmark script.

```sh
cd "$DISCORDJS_CHECKOUT"
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter 'discord.js^...' --filter '@discordjs/scripts...' --concurrency=4

cd "$GRAIN_CHECKOUT"
pnpm install --frozen-lockfile
cargo build --locked --release -p grain-cli
node examples/discordjs/benchmark-generation.mjs \
  "$DISCORDJS_CHECKOUT" target/release/grain "$BENCHMARK_OUTPUT" 5
```

The browser comparison uses a Worker configured for the Graindoc output and a second route that serves the upstream split files. Both can use the same R2 bucket under separate prefixes. For the versioned route, stage the upstream `main.*.api.json` files as `14.16.3.*.api.json` beneath the `discord.js` package and add a `versions.api.json` containing `[{"version":"14.16.3"}]`.

Apply both website patches in order. Use the same renderer build for all variants. Copy [the browser timing harness](benchmark-page.html) into the website’s `public` directory before starting it. Run the upstream mode with its split-file bucket URL. For Graindoc, set the Graindoc server URL and repeat with `GRAIN_CACHE_MS=0` and with the default cache. [Website integration](README.md#native-server-client)
