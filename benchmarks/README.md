# Engine benchmark

```sh
cargo build --release --locked -p grain-cli
python3 benchmarks/engine.py --runs 7
```

Measures the Rust extraction CLI with fresh compiler targets and reused artifacts, independently of site generation. First population is recorded separately; measured fresh/warm rounds alternate after warmup. Every model must be byte-identical. Compiler outputs are isolated in a temporary directory; OS caches are retained. The default 238-symbol fixture is a correctness and small-workload benchmark, not a large-project performance claim. Use `--manifest` to measure another locally available Cargo package.

# TypeScript extraction and linker benchmark

Build and retain a baseline release binary before changing the engine, then build the candidate. Supply local packages with their dependency trees already installed:

```json
[
  {
    "name": "discordjs",
    "manifest": "/path/to/discord.js/packages/discord.js/package.json",
    "entry": "/path/to/discord.js/packages/discord.js/typings/index.d.ts",
    "typescript": "/path/to/grain/node_modules/grain-typescript"
  }
]
```

```sh
python3 benchmarks/typescript-engine.py \
  --before /path/to/baseline-grain --after target/release/grain \
  --workloads /path/to/workloads.json --runs 5 \
  --output benchmarks/results/typescript-engine.json
```

The harness records the first observed run separately, then alternates five before/after rounds with a fresh process each time. It measures CLI wall time and OS peak RSS, checks exact output hashes on every run, and profiles stages in separate executions. It includes extraction, combined-model linking, and a separate symbolic-resolution stress case with serialized reference targets cleared. Link inputs always come from the baseline extraction so the comparison uses identical data. Existing compiler diagnostics remain visible; their severities are mapped to warnings for the link commands to allow comparison.

No package installation, site generation, renderer, browser, or persistent extraction cache is involved. OS file caches remain warm. Peak RSS is the OS process maximum, not a simultaneous sum of the Rust, Node, and Go processes. Run without concurrent builds or other benchmarks. On macOS, resource accounting through `/usr/bin/time -l` may require running outside the sandbox.

Set `GRAIN_PROFILE=1` on either CLI command to emit JSON lines prefixed with `GRAIN_PROFILE` to stderr. Stages include compiler startup, program/diagnostics, traversal, query counts and inclusive time, bridge decoding, conversion, linker phases, and JSON I/O. Nested timings overlap; do not sum totals and their child stages. No timing data enters the API model. The compiler's own work is included in its callers' wall time; this is not a Go CPU profile.

For an extraction-only comparison, add `--extract-only --profile-runs 5`. Uninstrumented rounds still supply wall-time and peak-RSS samples; `profile_samples` contains every separate profiling round. The native adapter now also emits `ts.native.program` and `ts.native.traversal`: actual transport request counts, transferred bytes, server processing time, estimated transport overhead, and fetched/materialized AST counts. These differ from `ts.checker.*` counters, which include cache hits. `ts.prefetch.queried.*` and `ts.prefetch.used.*` count prefetched locations and the distinct locations subsequently consumed. Native syntax-kind aliases can appear in their names, such as `FirstLiteralToken` for numeric literals.

Measure one declaration edit without touching the source package:

```sh
python3 benchmarks/typescript-source-edit.py \
  --before /path/to/baseline-grain --after target/release/grain \
  --package /path/to/typescript-package --compiler /path/to/native-typescript \
  --runs 5 --profile-runs 3
```

This copies the TypeScript package's manifest and `lib` directory into a temporary fixture, benchmarks the original, adds one optional member to `Node`, and benchmarks the edited version. Both binaries must agree byte-for-byte in each state, both must expose the new member, and the original package must remain unchanged. It measures fresh extraction after an edit; it does not claim incremental compiler reuse. See the [traversal follow-up](../docs/typescript-traversal.md) for retained optimizations and the rejected string-batching experiment.

## TypeScript allocation diagnostics

Save the baseline compiler source directory as well as the CLI binary before changing the adapter. Profile the bridge sources independently:

```sh
python3 benchmarks/typescript-memory.py \
  --variant before=/path/to/baseline/compiler/bridge.cjs \
  --variant after=crates/extractor-typescript/src/compiler/bridge.cjs \
  --workloads /path/to/workloads.json --workload typescript --runs 2
```

The diagnostic preload records Node heap spaces at stage boundaries. Separate modes observe natural GC, force Node GC and save Go heap profiles, or sample Node allocations including collected objects. The harness samples RSS for its own Node process and Go descendants with `ps`; sampled peaks can miss short bursts. The simultaneous tree peak is recorded separately from independent process peaks. Go pprof totals are decoded without requiring a Go installation. Heap/GC profiling changes execution and memory behavior: **use the ordinary CLI harness for performance claims**, and run diagnostics without concurrent builds or benchmarks. No forced GC or inspector hooks run in production.

Check propagation of a shared dependency edit in an isolated copy of two real workspace packages:

```sh
python3 benchmarks/typescript-dependency-edit.py \
  --before /path/to/baseline-grain --after target/release/grain \
  --workspace /path/to/discord.js --compiler /path/to/native-typescript
```

This copies Collection and Discord.js declarations and redirects their dependency symlinks within the fixture. It adds a member to `Collection`, checks that `LimitedCollection` inherits it, and checks that linking resolves it to the edited dependency symbol. Original declarations stay untouched. This is a correctness check, not a timing benchmark. See the [allocation follow-up](../docs/typescript-allocation.md) for measured outcomes and limitations.

For a Node sampling profile, pipe the bridge request as a JSON array of strings on standard input. The fields are entry, package manifest, tsconfig (empty for discovery), compiler package, bundled-package JSON, hosted-entry JSON, additional-entry JSON, primary-route JSON and rollup boolean. The bridge output is private to the matching Rust extractor. Compare the CLI models for parity when that internal representation changes.

```sh
node -e 'console.log(JSON.stringify(process.argv.slice(1)))' \
  /path/to/index.d.ts /path/to/package.json "" \
  "$PWD/node_modules/grain-typescript" '[]' 'null' '[]' 'null' false |
  GRAIN_PROFILE=1 node --cpu-prof --cpu-prof-dir=/tmp \
  crates/extractor-typescript/src/compiler/bridge.cjs > /tmp/compiler-output.json
```

See [findings and measured limits](../docs/typescript-engine-performance.md) and [raw comparison](results/typescript-engine.json).

# Linker memory comparison

Use `linker.py` to compare saved CLI binaries against identical existing model files without rerunning extraction:

```json
[
  {
    "name": "combined",
    "models": ["/path/to/first.api.json", "/path/to/second.api.json"],
    "messages": "/path/to/messages.json"
  }
]
```

`messages` is optional. If inputs already contain compiler errors, the earlier TypeScript benchmark's message file maps their severities to warnings without removing messages. Include both materialized and unresolved references, plus a model larger than 64 MiB to exercise the streaming path.

```sh
python3 benchmarks/linker.py \
  --binary original=/path/to/original-grain \
  --binary buffered=/path/to/buffered-grain \
  --binary compact=target/release/grain \
  --workloads /path/to/link-workloads.json --runs 9 \
  --output benchmarks/results/linker-memory.json
```

Variant order rotates and reverses across rounds. First-observed runs are recorded separately; every output hash, including profiling runs, must match. The harness records input hashes, binary hashes, individual wall-time/RSS samples, medians, and stage profiles. It keeps OS caches warm and uses a fresh process for every run. Avoid running builds or other benchmarks concurrently.

Inspect retained vector capacity separately:

```sh
cargo run --release --locked -p grain-model --example capacity -- \
  /path/to/first.api.json /path/to/second.api.json
```

This reports unused element storage for the named model vectors, not total allocator usage or RSS. It excludes string backing allocations and extension payloads. See [the memory follow-up](../docs/linker-memory.md) for measured results.

# JSON serialization

The serialization comparison reuses the linker harness with separate repeated stage profiling:

```sh
python3 benchmarks/linker.py \
  --binary before=/path/to/baseline-grain --binary after=target/release/grain \
  --workloads /path/to/link-workloads.json --runs 9 --profile-runs 9 \
  --output benchmarks/results/json-serialization.json
```

Add `"stdout": true` to a workload to redirect the CLI's stdout to a file rather than use `-o`. Both paths check output hashes. Uninstrumented rounds supply total wall-time and RSS medians; separate instrumented rounds supply `stage_median_ms`. Repeated occurrences of a stage, such as reads of multiple model files, are summed within each round before taking the median. Parent stages still overlap their child stages and must not be summed together.

`json.write` measures the actual production output path, including serialization, buffer flush, and file publication. The unchanged output is pretty JSON with a trailing newline. File and stdout buffers remain 8 KiB.

Count logical formatter writes independently of filesystem buffering:

```sh
cargo run --release --locked -p grain-cli --example serialization -- /path/to/model.json
```

The counting sink reports logical writes and bytes, not system calls or elapsed time. It compares serde_json's default indentation with the block-indentation formatter. See [the serialization report](../docs/json-serialization.md), [raw timings](results/json-serialization.json), and [write counts](results/serialization-writes.json).

# Standalone generator benchmark

Build a release binary, then run the dependency-free Python harness:

```sh
cargo build --release -p grain-cli
python3 benchmarks/generator.py --pages 1000 10000 --runs 3
```

Results go to `.grain/generator-benchmark.json`. The harness records wall time, stage timings, peak process RSS, artifact bytes/count, work counters, hashes, and raw OS timing output. Each cold run starts with a fresh output directory; it does **not** flush OS file caches. No-change output must match the previous output exactly. A separate edit measurement records the full-rebuild behavior of M1 without calling it incremental caching.

The corpus contains 25-page sections, roughly 1.2 KB of Markdown per page, local links, a shared include, a table on each page, and unique Rust code on 20% of pages. The bounded section navigation links to a complete page directory. Search data and all bundled assets are included. There is no source-language extraction, installation, network access, or browser timing in this workload.

The script uses `/usr/bin/time -l` on macOS and `-v` on Linux. Run it without concurrent compilation or other performance tests. Results are synthetic publishing measurements, not a competitor comparison or production latency estimate. Browser search indexing happens lazily in a worker and must be measured separately for large corpora.

## M3 incremental publication

```sh
cargo build --release --locked -p grain-cli
python3 benchmarks/generator-incremental.py --pages 1000 10000 --runs 3
```

The M3 harness separates uncached computation, empty Graindoc caches, warm caches, and repeated prose edits. It records work counters, stages, wall time, RSS, clean-output parity, and a separate Node experiment comparing full MiniSearch indexing with replacement of changed records. It also measures imported and live TypeScript/Rust sites. OS/compiler caches are retained, and browser latency is measured separately. On macOS, `/usr/bin/time -l` needs permission to query process resource counters. The original `generator.py` now explicitly uses `--no-cache` so its fresh-build measurements remain comparable.

## TypeScript incremental extraction

Build the public session API's JSON-lines example harness:

```sh
cargo build --locked --release -p grain-extractor-typescript --example session
python3 benchmarks/typescript-incremental.py \
  --workloads /path/to/workloads.json --runs 5 \
  --directory .grain/ts-incremental/performance \
  --output benchmarks/results/typescript-incremental-performance.json
```

It compares isolated fresh extraction, first session extraction, unchanged-result reuse, and forced extraction using the retained compiler. `ms` measures the extraction API only, excluding package output writing and linking. Every unlinked package must have the same SHA-256. The example also serves as a small embedding reference: stdin accepts `{"output":"package.json"}`, `{"fresh":true}`, or `{"close":true}`. `{"isolated":true}` exercises the original fresh extractor for comparison.

Measure real edits without modifying source checkouts:

```sh
PYTHONDONTWRITEBYTECODE=1 python3 benchmarks/typescript-incremental-edits.py \
  --package /path/to/typescript-5-package --workspace /path/to/discord.js \
  --compiler /path/to/native-typescript --runs 5 \
  --directory .grain/ts-incremental/edits \
  --output benchmarks/results/typescript-incremental-edits.json
```

Each iteration adds a uniquely named member to an isolated TypeScript `Node` declaration or a shared Collection dependency. It checks that the package changed, that the next call reuses it, and that a separate fresh compiler produces exactly the same bytes. Add `--memory` in a **separate diagnostic run** to execute 66 distinct edits per workload, cross two worker-recycling boundaries, and sample Rust/Node/Go RSS with `ps`. Sampling can miss brief peaks. Use `typescript-incremental.py --memory` for repeated forced extractions without edits. Run measurements without concurrent builds, tests, or other benchmarks.

See [session design and limitations](../docs/typescript-incremental.md).

To compare fixed-width prose edits with the experimental export reuse path, add `--prose` to the edit harness and run it with `GRAIN_EXPERIMENTAL_PROSE_REUSE=0` and `GRAIN_EXPERIMENTAL_PROSE_REUSE=1`. The harness changes the text of one leading JSDoc comment in an isolated TypeScript declaration package. The shared dependency case still changes a type declaration. `GRAIN_PROFILE=1` records stage timings and the `ts.prose_edits` counter in the session's stderr log.

For a separate memory comparison, add `--memory --memory-runs 40 --local-only`. The harness samples the Rust, Node, and Go process tree during each request and at the request boundary. It verifies output against a fresh extractor in a separate process and checks that worker processes exit.

# Cold registry visits

Build each revision's release CLI and production `apps/registry-docs` site before timing. With workspace dependencies, Chromium for Playwright, and a supported Python installed, run from the repository root:

```sh
GRAIN_PYTHON=/absolute/path/to/python3.13 node benchmarks/registry-visits.mjs \
  /baseline/apps/registry-docs /baseline/target/release/grain \
  /candidate/apps/registry-docs /candidate/target/release/grain 3 > visits.jsonl
```

The primary workload generates all entry points of `discord-api-types@0.38.62` and opens a real declaration under `./v10`. Controls cover a package with companion typings, a package with transitive dependencies, a Rust trait and a typed Python class. The harness copies the production builds to temporary directories, starts Next on loopback port 3176 (override with `BENCH_PORT`), and uses fresh Graindoc, npm and Next fetch caches for each cold visit. Each revisit uses a fresh browser context and the same server. The harness checks the requested signature, model publication and generation count. Output times are milliseconds since navigation start. `usable` measures the first observed visible signature, `ttfb` the first response byte, and `end` the document response end. OS file caches, DNS and upstream registry/CDN caches are outside the harness. Use exact releases and compare on the same machine without concurrent builds.

For stage timings, run the same release CLI separately with an empty npm cache:

```sh
scratch=$(mktemp -d)
GRAIN_PROFILE=1 npm_config_cache="$scratch/npm" target/release/grain registry npm discord-api-types@0.38.62 \
  --registry https://registry.npmjs.org/ --typescript apps/registry-docs/node_modules/grain-typescript \
  --format local-fragments --minimum public --include-referenced --output "$scratch/model" --graph "$scratch/graph.json"
```

The `registry.acquire_extract` timer includes installation, compilation and conversion. `link.total`, `registry.trim` and `fragments.write` follow it. Compare full and local index serialization by repeating with `--format fragments` and a new scratch directory.

On the recorded arm64 macOS run, the median time to the Discord v10 signature across three cold visits per build fell from 4.206 s to 3.301 s. Repeat visits took 234 ms and 235 ms. A separate profiled run of the candidate spent 1.068 s writing full HTTP fragments and 0.299 s writing the registry server's local fragments. Both layouts produced byte-identical Discord package metadata, compact indexes, dependency graphs and all 881 declaration chunks. The full layout also publishes indexes for remote clients. See the [raw samples, stage profiles and binary hashes](results/registry-cold-visits.json).

For a Discord-only comparison, set `BENCH_RELEASE=/npm/discord-api-types/0.38.62` on the browser benchmark command above. Pass the same built app twice to isolate engine changes and supply a different CLI binary for each side. The [Discord cold-visit follow-up](results/discord-api-types-cold.json) includes the paired browser samples, separate npm and compiler measurements, fragment and graph digests, and peak individual-process memory.

### Parallel fragment writes and registry index reuse

The [Discord API Types results](results/discord-api-types-fragments.json) separate a CLI-only change on a fixed production site from the full comparison with both sites rebuilt. To include hover previews, set `BENCH_PREVIEW=1` with `BENCH_RELEASE=/npm/discord-api-types/0.38.62` and run seven rounds. After the warm navigation the harness checks the signature in four consecutive local preview responses. The first includes any route startup work. The other three measure reuse without a browser HTTP cache.

For packages with at least 4,096 symbols, Graindoc assigns chunk ordinals during serialization and sends completed bodies to up to three writer threads. Each queue holds at most two waiting chunks. The writer stage finishes before index and manifest publication. The `fragments.chunks` profile covers both serialization and writing and is included in `fragments.write`.

The fixed-site comparison measured 281 to 142 ms for fragment publication, 120 to 86 ms for TypeScript conversion, and 2.90 to 2.67 s to a visible cold signature. CLI peak individual-process RSS fell from 329 to 307 MiB. npm timing varied between samples. All 881 chunks, the dependency graph, Graindoc diagnostics and both indexes excluding diagnostics matched. Both binaries showed the existing intermittent TypeScript `ts2559` diagnostic in `payloads/v8/guild.d.ts`.

With both the CLI and server changes, the seven paired browser runs measured a median 3.69 to 3.26 s for cold signatures and 443 to 151 ms for warm signatures. First previews fell from 163 to 50 ms and subsequent previews from 91 to 3 ms. The two complete builds showed more timing variation than the fixed-site runs, including a cold visit over five seconds on each side. These are local results with the page and preview sharing one Node process.

An isolated Node heap check on the Discord package measured about 31 MiB of extra retained heap with the crawler cache enabled after three visits and forced garbage collection. The [registry cache limits](../apps/registry-docs/README.md) apply to encoded bytes and idle time.

## TypeScript bridge and linker follow-up

The [paired results](results/discord-api-types-edge.json) use the optimized CLI from the preceding comparison as the baseline. Both CLIs ran against the same production site. Across seven alternating pairs on macOS arm64, the new CLI generated all Discord API Types entry points faster in every pair. The requested v10 signature also appeared sooner in every cold pair.

| Median | Previous CLI | Updated CLI |
| --- | ---: | ---: |
| Fresh generation including npm | 2,355 ms | 2,210 ms |
| npm install | 560 ms | 560 ms |
| Native checker requests during traversal | 2,619 | 1,818 |
| Bridge serialization and Rust decoding, summed stage medians | 124 ms | 97 ms |
| Linking | 109 ms | 57 ms |
| Public API filtering | 50 ms | 41 ms |
| Visible signature on a cold visit | 2,694 ms | 2,575 ms |
| Visible signature on a warm visit | 73 ms | 74 ms |
| Peak RSS of the largest individual process | 307 MiB | 304 MiB |

The bridge batches inherited property queries across sibling declarations and sends export roots with entry-point indexes. Rust reconstructs member paths for each alias. A separate preinstalled run reduced bridge output from 20.37 MB to 15.22 MB. The linker now indexes routes by package and path, sorts offsets for large records, and preserves the input order of ties.

All 881 chunks, the graph, both indexes excluding diagnostics and the Graindoc diagnostics matched. Both CLIs produced the same two variants of TypeScript diagnostic output. Complete single-entry models matched byte for byte on Discord.js, Discord API Types and TypeScript with the native compiler, and on Discord API Types with TypeScript 5.9.3.

## Verified npm archive and streaming compiler output

The [paired samples and output hashes](results/discord-api-types-public-tarball.json) use the preceding optimized release binary and its production site as the baseline. The candidate CLI adds `--public-tarball` to the fresh-cache command above and fetches its own metadata. The candidate site reuses the exact-version metadata requested for the package page. All seven candidate browser generations fetched the archive directly. The baseline used npm seven times.

| Median over seven cold pairs | Previous | Updated |
| --- | ---: | ---: |
| Package acquisition | 550 ms | 305 ms |
| TypeScript compilation including decoding | 1,166 ms | 1,122 ms |
| Fresh CLI generation | 2,213 ms | 1,877 ms |
| Visible signature on a cold visit | 2,634 ms | 2,316 ms |
| Visible signature on a warm visit | 75 ms | 73 ms |
| Peak RSS of the largest process | 305 MiB | 305 MiB |

The baseline acquisition measurement times npm install. The candidate measures the `npm.public_tarball` stage including metadata, download, integrity verification and extraction. In the one-shot compiler path, `ts.decode_stream` now overlaps serialization within `ts.bridge_process`. Compare `ts.compile_total` across these builds. Standalone bridge profiling and retained compiler sessions still use the JSON envelope.

Cold CLI generation improved in six of seven pairs. The requested signature appeared sooner in all seven cold browser pairs. The graph, all 881 chunks, both indexes excluding diagnostics and Graindoc diagnostics matched across every run. Both builds produced the same two variants of TypeScript diagnostic output. Network timings vary. The direct acquisition results apply to eligible public packages with embedded declarations and no runtime dependencies.

## Private registry index and artifact serving

[Discord API Types measurements](results/discord-api-types-registry-cache.json) compare the previous public-tarball build with the new private registry layout on the same machine. Both CLIs use the verified archive path. The seven paired production visits measure the visible `RESTPutAPIApplicationCommandsResult` signature under `./v10`. Every warm visit reused the cold generation.

| Median | Previous | Updated |
| --- | ---: | ---: |
| Fragment writing | 161 ms | 109 ms |
| Fresh CLI generation | 1,944 ms | 1,855 ms |
| Cold visible signature | 2,424 ms | 2,318 ms |
| Warm visible signature | 77 ms | 79 ms |
| Peak RSS of largest CLI process | 306 MiB | 305 MiB |
| Package indexes on disk | 27.90 MB | 3.39 MB |
| All fragments including indexes | 52.30 MB | 27.78 MB |
| First declaration from a prebuilt directory | 165.6 ms | 73.6 ms |
| Retained crawler heap | 28.1 MiB | 15.4 MiB |

The cold signature appeared sooner in five of seven pairs. Network and machine load vary between runs. All 14 CLI runs matched on the dependency graph, 881 declaration chunks, decoded metadata for 13,623 symbols and 34,542 exports, and diagnostics. The public fragment format stays unchanged. The last two rows use a separate ten-pair local test with a fresh Node process per observation after one warm-up pair. Startup is excluded. Heap measures the change in Node heap after explicit garbage collection with the view still reachable.

```sh
target/release/grain registry npm discord-api-types@0.38.62 --public-tarball --registry https://registry.npmjs.org/ --typescript node_modules/grain-typescript --minimum public --include-referenced --format local-fragments -o .grain/bench-local
target/release/grain registry npm discord-api-types@0.38.62 --public-tarball --registry https://registry.npmjs.org/ --typescript node_modules/grain-typescript --minimum public --include-referenced --format registry-cache -o .grain/bench-private
node --expose-gc benchmarks/registry-open.mjs .grain/bench-local .grain/bench-private
cargo build --release --locked -p grain-server --features example-server --example serve
node benchmarks/artifact-server.mjs .grain/bench-local target/release/examples/serve
```

The HTTP comparison uses the same public files on localhost ports 3101 and 3102. It measures complete sequential GETs with keep-alive. Each of five rounds verifies response digests and then averages 100 manifest requests, 100 declaration requests and five index requests. Pass additional server executables before the final Axum executable to include older builds. The benchmark also sends requests through a minimal Node HTTP proxy to that last executable.

| Median time per GET | Manifest | 32 KB chunk | 12.57 MB index |
| --- | ---: | ---: | ---: |
| Previous Node Fetch handler | 0.41 ms | 0.39 ms | 12.25 ms |
| Updated Node Fetch handler | 0.40 ms | 0.36 ms | 10.62 ms |
| Previous Rust Axum server | 0.20 ms | 0.26 ms | 46.76 ms |
| Updated Rust Axum server | 0.15 ms | 0.16 ms | 5.98 ms |
| Node HTTP proxy to updated Axum | 0.34 ms | 0.31 ms | 9.96 ms |

These are local transfer times. The proxy experiment uses two processes and omits Fetch conversion. In-process native bindings, concurrent load and wide-area network performance remain unmeasured. Registry pages open fragments directly through the crawler, so these HTTP savings apply to artifact hosting only.

## In-process Rust crawler

[Paired measurements and raw observations](results/discord-api-types-native-crawler.json) compare JavaScript with a Node-API addon in the same production build on macOS arm64. Both read the same compact registry format. The complete decoded metadata, 4,990 diagnostics, 13,623 symbols, 34,542 exports, ordered walks and root navigation for all 31 entry points matched. The selected Discord API Types declaration also matched.

| Median | JavaScript | Node-API |
| --- | ---: | ---: |
| First declaration in a fresh Node process | 44.63 ms | 15.65 ms |
| First sidebar batch of 1,719 rows | 1.60 ms | 2.68 ms |
| Peak process RSS | 111.1 MiB | 76.0 MiB |
| Visible signature with prebuilt files, fresh Next process | 652 ms | 470 ms |
| Visible signature after fresh npm generation | 2,325 ms | 2,325 ms |
| Warm revisit after generation | 73.4 ms | 72.7 ms |

The first three rows use ten alternating pairs after one warm-up pair. The first declaration includes addon loading, manifest, index, navigation and symbol chunk. Process startup is excluded. Peak RSS includes native memory and was sampled after the first sidebar batch. Retained JS heap alone excludes the Rust index. Cached symbol lookups including a promise round trip were about five microseconds on both implementations.

The remaining rows use seven alternating browser pairs per cache condition. The prebuilt case starts a new offline server with previously generated files. The cold case includes npm network access and compiler work. Each warm navigation uses a new browser context on the same server. Browser signature visibility includes streaming and rendering. With prebuilt files, response end moved from 338 to 308 ms, so the larger visible-signature difference cannot be attributed entirely to server computation. Preview and warm timings varied. A separate instrumented run verified one native index open across both visits and four previews per server.

To reproduce, use the same registry cache directory for both crawler arguments. Pass a root containing one generated Discord API Types model under its registry cache key, including `dependencies.json`, as `BENCH_MODELS` for the prebuilt visits. The root is copied into an isolated temporary directory per sample.

```sh
export BENCH_NATIVE="$(node packages/crawler/scripts/build-native.mjs)"
node --expose-gc benchmarks/registry-open.mjs "$MODEL" "$MODEL"
export BENCH_RELEASE=/npm/discord-api-types/0.38.62 BENCH_PREVIEW=1
BENCH_MODELS="$ROOT" node benchmarks/registry-visits.mjs apps/registry-docs target/release/grain apps/registry-docs target/release/grain 7
node benchmarks/registry-visits.mjs apps/registry-docs target/release/grain apps/registry-docs target/release/grain 7
```

## TypeScript extraction on a cold registry visit

[Seven alternating release pairs](results/discord-api-types-compiler.json) compare the previous registry-cache CLI with the optimized extractor on macOS arm64. Both generated every route for `discord-api-types@0.38.62` from a fresh public tarball. Browser runs used the same production site and default JavaScript crawler, with a new server and empty caches for each cold visit. Each visit loaded the requested v10 signature and its warm revisit reused the generated model.

| Median | Previous | Optimized |
| --- | ---: | ---: |
| TypeScript traversal traffic received | 44.51 MB | 36.88 MB |
| TypeScript traversal | 1,079 ms | 1,020 ms |
| Rust conversion | 100.6 ms | 72.2 ms |
| Full CLI generation | 2,283 ms | 2,175 ms |
| Peak individual process RSS | 306.9 MiB | 292.7 MiB |
| Cold response end | 2,142 ms | 2,061 ms |
| Cold visible signature | 2,322 ms | 2,327 ms |
| Warm visible signature | 73.1 ms | 73.2 ms |

The bridge skips redundant property lookups for simple, unmerged interfaces and loads wildcard export tables on demand. Rust assigns IDs in compiler order and processes documentation alongside export expansion for large inputs. The two parallel stages overlap within conversion.

The graph, 881 chunks, decoded index excluding diagnostics, and Graindoc diagnostics matched for all 13,623 symbols and 34,542 exports. Two optimized samples omitted the compiler's intermittent `ts2559` for `payloads/v8/guild.d.ts`. Both diagnostic hashes also occur in the [earlier fragment comparison](results/discord-api-types-fragments.json). Separate single-entry extractions of discord.js, Discord API Types and TypeScript matched byte for byte under both TypeScript 7.1.1-rc and 5.9.3.

The faster response did not improve time to a visible signature. In six additional cold visits with the optimized CLI, three per crawler, React scheduled its streamed reveal callback (`$RV`) for 2,300 ms after navigation start. Each callback waited 210–278 ms. The trace recorded the original timer delays without changing them. This behavior depends on the React build and when the response arrives.

## Streaming a declaration with the redesigned registry

[Seven alternating Chromium pairs](results/discord-api-types-react-stream.json) used the design merged in #5 and the same optimized CLI on macOS arm64. Both builds preserve the sidebar during navigation. The second build imports Shiki on demand, prepares its TypeScript grammar during cold generation and animates the package reveal. The benchmark opens the v10 `RESTPutAPIApplicationCommandsResult` declaration of `discord-api-types@0.38.62`.

| Median | Previous Suspense boundary | Preload and view transition |
| --- | ---: | ---: |
| Cold response end | 2,072 ms | 1,945 ms |
| Cold signature in layout | 2,332 ms | 2,011 ms |
| Warm signature in layout | 76.5 ms | 78.7 ms |

Each cold visit used fresh npm, model and Next fetch caches. Its warm revisit opened a new browser context on the same server without regenerating the package. The monitored signature had to contain the requested symbol and occupy space. Chrome reported one view transition per cold visit with the new build and none on warm revisits. The median transition finished at 2,151 ms. In two samples the declaration arrived after the transition finished. The 321 ms median layout improvement includes React scheduling and network variability. It does not predict the savings on an individual visit.

Use `BENCH_RELEASE=/npm/discord-api-types/0.38.62` with `benchmarks/registry-visits.mjs` and pass the same release binary for both builds. Set `BENCH_TRANSITIONS=1` to collect view transition timing alongside the signature measurement.

### React cold generation

[Three rotating rounds](results/react-cold-generation.json) on macOS arm64 used React 19.3.1 and @types/react 19.3.3. Each invocation started with a new npm cache, temporary home, process and model directory. The measurements include npm installation and declaration discovery. They exclude the website and its deployment bundles. Run the release CLI with `GRAIN_PROFILE=1` and `NODE_ENV=production` to collect stage timings.

```sh
target/release/grain registry npm react@19.3.1 --registry https://registry.npmjs.org/ \
  --typescript node_modules/grain-typescript --format registry-cache --minimum public \
  --include-referenced -o "$output" --graph "$output/dependencies.json"
```

| Median | Before | Skip redundant DOM fallbacks | Also assemble inherited properties in Rust |
| --- | ---: | ---: | ---: |
| Full invocation | 7,139 ms | 3,257 ms | 3,019 ms |
| Successful compiler pass | 5,267 ms | 1,609 ms | 1,393 ms |
| Bridge serialization | 1,227 ms | 243 ms | 55 ms |
| Peak Node bridge RSS | 611 MiB | 404 MiB | 310 MiB |

The traversal prototype and final build both skipped 284 empty fallback declarations and reduced native traversal requests from 23,363 to 7,321. The final guard checks that the entire declaration file consists of empty interfaces with only local bases. All nine public outputs matched byte for byte, including the dependency graph. The small sample and network variation limit conclusions about end-to-end speed on other hosts.

## Scoped registry generation and native navigation

Run these commands from the workspace root after installing the pinned dependencies.

```sh
cargo build --release --locked -p grain-cli
node benchmarks/registry-scope.mjs 3
```

[Three alternating pairs](results/shared-registry.json) compared full-package extraction with `--subpath ./v10` using the same release binary and `discord-api-types@0.38.62`. Each invocation used a fresh home, npm cache and output directory. Wall time includes the public download. After timing, the harness opens the requested signature and compares ordered export paths, names, kinds, overloads and the number of advertised entry points.

| Median | Full release | v10 only |
| --- | ---: | ---: |
| Cold CLI | 1,937 ms | 1,044 ms |
| TypeScript compilation | 1,192 ms | 556 ms |
| Native traversal requests | 1,701 | 565 |
| Node bridge peak RSS | 306 MiB | 170 MiB |

All 5,516 v10 export routes matched and both modes advertised 31 entry points. Seven internal IDs have different disambiguation suffixes across scopes. The website resolves the requested export within its entry point when following a saved link.

The same results file includes a separate comparison of the native crawler on a complete snapshot. Looking up members of 256 parents took 6.81 ms before indexing and 1.56 ms afterwards, with both indexes warm and identical ordered member IDs. The browser samples measure response sizes. The two-server test used a loopback store and measured complete HTTP responses. Neither measures time to a visible signature in production.

## Discord.js documentation CI

Run only in a dedicated temporary clone of discordjs/discord.js. The harness temporarily changes the package docs scripts, replaces generated docs, and restores package manifests on exit. Use an empty results directory outside both checkouts. A run interrupted by a hard kill can leave the clone modified.

```sh
cargo build --locked --release -p grain-cli
work=$(mktemp -d)
git clone https://github.com/discordjs/discord.js.git "$work/discord.js"
(cd "$work/discord.js" && pnpm install --frozen-lockfile && touch .grain-disposable)
python3 benchmarks/discord-ci.py "$work/discord.js" "$work/results" --runs 3 --verify-bridge node_modules/grain-typescript
```

The baseline runs the main-branch documentation workflow's `pnpm run docs` with four Turbo workers. Both variants warm `pnpm run build` before timing and check the number of cache misses. The Graindoc variant replaces only API Extractor and split generation with `graindoc run` producing a model and fragments. Both run the upstream declaration builds and JavaScript docgen. Graindoc also reads the same JavaScript sources with its built-in JSDoc parser. The package list and entry, tsconfig and bundle settings come from the checkout.

`samples.json` contains wall times in seconds. `inputs.json` fingerprints the source tree, generated declaration files, configs, lockfile and docgen output excluding its timestamp. `coverage.json` compares package-local public paths and events. Multiple overloads sharing a path count once. Matching names do not establish signature or prose parity. The two output formats have different schemas. The optional `--verify-bridge` check uses the installed Graindoc compiler package to regenerate every model after timing. A byte mismatch fails the run and records both SHA-256 hashes in `backends.json`.

[Recorded CI comparison](results/discord-ci.json) includes package-level volume, remaining path and source differences, and model hashes. Counts describe the input trees, including the same external declarations in each bundle that uses them. They do not count compiler reads. Source locations compare the top-level name and file, including JSDoc origins. Computed or quoted keys and inherited members are reported separately from direct export paths.

## Discord.js extraction parity

Use a discord.js checkout with installed dependencies and built workspace packages. Install Graindoc's pinned compiler with pnpm. Build the runner once with the tsrs feature, then run both backends against the same declaration entry, docs config and bundled packages.

```sh
RUSTFLAGS="-C target-cpu=native" cargo +1.100.0 build --locked --profile throughput -p grain-extractor-typescript --features tsrs --example discord
python3 benchmarks/discord-extraction.py /path/to/discord.js --runs 10
```

The runner uses tsrs for native extraction and the pinned TypeScript bridge for comparison. It times fresh processes through compact JSON output, excludes one warmup per backend, and alternates run order. Every output must match the bridge's first SHA-256 exactly, including row order and diagnostics. Hashing occurs outside the timed interval. This benchmark stops before linking or site generation.

## Discord full generation

Use an installed `discord-api-types` package and a discord.js checkout with built workspace dependencies. Add `--date-fns` to cover the ESM root and every named import declaration of date-fns 4.4.0. Pass a saved baseline CLI to compare the Node compiler and external JSDoc extension against the Rust implementation.

```sh
cargo +1.100.0 build -p grain-cli --release --features tsrs --locked
RUSTFLAGS="-C target-cpu=native" cargo +1.100.0 build -p grain-cli --profile throughput --features tsrs --locked
python3 benchmarks/discord-generation.py /path/to/node_modules/discord-api-types /path/to/discord.js \
  --date-fns /path/to/node_modules/date-fns --baseline /path/to/baseline/grain --native target/release/grain --native target/throughput/grain --runs 5
```

The CPU-specific binary is intended for the build machine. Each sample launches a new CLI process, creates fresh HTTP fragments and includes all file writes. Dependency downloads and output verification are outside the timer. Native runs use an empty executable search path. The script alternates build order and checks hashes of the declaration chunks, metadata excluding diagnostics, prefetch hints, overview and routes. It reports diagnostic counts and hashes of distinct diagnostics separately. The publication hash includes every JSON file, including diagnostics and the manifest. Each result group follows the command-line order with the optional baseline first.

To compare two native revisions, save the earlier binary before rebuilding and pass it as the first `--native` argument. The [recorded comparison](results/discord-tsrs.json) uses the original Node baseline, previous throughput build, updated release build and updated throughput build in that order. For the standalone series, pass only `--native target/throughput/grain --runs 10` with the same package paths. Stage timers overlap during semantic checking, declaration traversal, comment parsing and fragment publication.

## Prisma CLI

The production failure on `prisma@8.0.0-rc.45` occurred during installation. Measure dependency acquisition separately from HTTP fragment generation. Use Node 24, npm 11 and pnpm 11.25.0 on macOS or Linux.

```sh
python3 benchmarks/prisma-install.py
# Use an isolated project outside the repo so pnpm cannot reuse a workspace install.
project=$(mktemp -d)
printf '{"private":true,"dependencies":{"prisma":"8.0.0-rc.45"}}' > "$project/package.json"
pnpm --dir "$project" install --ignore-scripts --no-optional
python3 benchmarks/discord-generation.py --prisma "$project/node_modules/prisma" \
  --baseline target/release/grain --native target/release/grain --runs 7
```

Use a CLI built with the tsrs feature as above. Add the same `--prisma` option to the Discord and date-fns command to run them together. Each sample must publish the `./config` export and a `definePrismaConfig` signature containing `ServiceConfig`.

[Recorded samples](results/prisma.json) include one cold and one warm install per configuration. The warm run installs into a fresh directory with the same manager cache and no lockfile. Disk totals from `du -sk` include the cache, store and all projects created so far in that trial. They count hard links once and may overstate physical space for filesystem clones. Network times vary. The seven alternating generation runs per backend used installed npm and default pnpm trees. All publication hashes matched.

### Documentation benchmark card

Open [the comparison card](discord-card.html) locally. For the measured series use the CI command above with `--runs 4 --memory` on macOS. Both tools start twice. The card compares the median elapsed times and the median of the four per-run peak physical footprints. Input verification and the optional bridge comparison run outside the measurements.

Each `{tool}-{round}.json` row records elapsed seconds, observed process count, combined physical footprint in bytes and combined resident bytes. The sampler traverses descendants from pnpm approximately every 50 ms. It sums simultaneous macOS `ri_phys_footprint` readings before selecting the highest sample. Short spikes may be missed. Summed RSS can count shared pages more than once, so the card uses physical footprint. The earlier three-run series in `results/discord-ci.json` was timed without this sampler.

## Graindoc in a browser

Run `node benchmarks/discord-wasm.mjs /path/to/discord.js /path/to/packages/wasm` with a release build of the experimental WASM package and Chromium installed through the conformance workspace. Use the discord.js revision in `results/discord-ci.json` and build the package docs first. The module directory can be in a separate checkout.

Pass a third argument of `auto` (default) or a positive worker count, for example `node benchmarks/discord-wasm.mjs /path/to/discord.js /path/to/packages/wasm 2`. Automatic selection uses up to four logical processors and falls back to one. Each Web Worker owns a compiler. The timer covers dispatch through receipt of all audit summaries. It excludes browser launch. Cold and warm calls share the same workers within a context.

The [historical single-worker browser sample](results/discord-wasm.json) ran in Chromium on Apple silicon. A single module worker processes the 382 workspace declarations from 13 TypeScript packages sequentially. Their input digests matched the native benchmark. Each of four fresh browser contexts runs once with module initialization and once with the same loaded module. Both calls regenerate the model and Markdown. The clock starts after delivery of declaration text and excludes browser startup, network transfer, declaration builds, output inspection and disk writes.

Median first call was 1.63 s and repeat generation was 1.24 s. This is a separate workload. The browser API does not run JavaScript docgen or bundle external packages. The standalone discord.js typings also exceeded Chromium’s default stack in the full-workload trial. Across the 13 completed packages, 708 of 2,435 upstream top-level names matched. All 1,727 missing names were in `@discordjs/core`, which bundles discord-api-types in CI. Do not compare browser timings directly with end-to-end CI timings.
