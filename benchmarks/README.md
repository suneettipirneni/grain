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

For a Node sampling profile, invoke `crates/extractor-typescript/src/compiler/bridge.cjs` directly with `node --cpu-prof`. Its positional arguments are entry, package manifest, tsconfig (empty for discovery), compiler package, bundled-package JSON, hosted-entry JSON, additional-entry JSON, primary-route JSON, and rollup boolean. For example:

```sh
GRAIN_PROFILE=1 node --cpu-prof --cpu-prof-dir=/tmp \
  crates/extractor-typescript/src/compiler/bridge.cjs \
  /path/to/index.d.ts /path/to/package.json "" \
  "$PWD/node_modules/grain-typescript" '[]' 'null' '[]' 'null' false \
  > /tmp/compiler-output.json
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

The M3 harness separates uncached computation, empty Grain caches, warm caches, and repeated prose edits. It records work counters, stages, wall time, RSS, clean-output parity, and a separate Node experiment comparing full MiniSearch indexing with replacement of changed records. It also measures imported and live TypeScript/Rust sites. OS/compiler caches are retained, and browser latency is measured separately. On macOS, `/usr/bin/time -l` needs permission to query process resource counters. The original `generator.py` now explicitly uses `--no-cache` so its fresh-build measurements remain comparable.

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

The primary workload generates all entry points of `discord-api-types@0.38.62` and opens a real declaration under `./v10`. Controls cover a package with companion typings, a package with transitive dependencies, a Rust trait and a typed Python class. The harness copies the production builds to temporary directories, starts Next on loopback port 3176 (override with `BENCH_PORT`), and uses fresh Grain, npm and Next fetch caches for each cold visit. Each revisit uses a fresh browser context and the same server. The harness checks the requested signature, model publication and generation count. Output times are milliseconds since navigation start. `usable` measures the first observed visible signature, `ttfb` the first response byte, and `end` the document response end. OS file caches, DNS and upstream registry/CDN caches are outside the harness. Use exact releases and compare on the same machine without concurrent builds.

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
