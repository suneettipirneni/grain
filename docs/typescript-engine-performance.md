# TypeScript extraction and linker profiling

These Apple Silicon measurements cover headless extraction and model loading. They exclude site generation.

The historical results below cover the initial optimization pass on 2026-12-11. The subsequent [linker memory follow-up](linker-memory.md) reduces the combined-link peak from 322 MiB to 247 MiB while retaining the speed improvement.

## In-process TypeScript extraction

The CLI, registry and extractor enable `tsrs` by default. Build with Rust 1.100. Local packages, workspaces and registry declarations use the in-process compiler.

```sh
cargo +1.100.0 build --release --locked -p grain-cli
GRAIN_PROFILE=1 target/release/grain run --config graindoc.json
```

The compiler, checker and declaration traversal run in the Graindoc process. The native compiler uses its own bundled libraries. This avoids starting a compiler worker and transferring declarations over IPC. Package installation and configured documentation extensions can still run external programs. For discord.js, the [built-in JSDoc parser](doc-parsers.md#in-process-jsdoc-for-declaration-builds) can parse source files while the compiler checks declarations. The native benchmark runs with an empty executable search path.

[Reusable sessions](typescript-incremental.md), declaration rollups and local declaration maps run in-process. Supply a `typescript` path or set `GRAIN_TYPESCRIPT_BACKEND=bridge` to use a JavaScript compiler installation. An explicit `GRAIN_TYPESCRIPT_BACKEND=tsrs` overrides the compiler path. Use `--no-default-features` for a bridge-only CLI. Run `graindoc rollup --manifest package.json --minimum public -o public.d.ts` to emit a public declaration bundle.

For package-owned declarations, including files reached through re-exports, the adapter checks an explicit `sourceMappingURL` or an adjacent `.map` file. It reads version 3 maps with local sources, including inline base64 and percent-encoded maps. Source links and diagnostics retain the declaration coordinates when the original source is absent, outside the package, or the range cannot be mapped to a single file. Bundled dependencies keep their dependency-relative declaration locations.

The hosted registry uses native NodeNext resolution for npm packages and runs tsrs without a JavaScript compiler. Automatic resolution tries import before require. It does not attempt a silent retry with a different compiler.

For a local installation tuned to the build machine, use the throughput profile. This binary can require CPU instructions unavailable on other machines.

```sh
RUSTFLAGS="-C target-cpu=native" cargo +1.100.0 build -p grain-cli --profile throughput --locked
GRAIN_TYPESCRIPT_BACKEND=tsrs target/throughput/grain run --config graindoc.json
```

### Work shared within one generation

- After binding, one checker traverses the declarations while the compiler pool collects semantic diagnostics. Traversal owns its checker and allocation region. The two paths join before Graindoc releases the compiler program. Single-threaded programs use the pool sequentially.
- The native reader reuses semantic type rendering within a declaration. It derives annotation links from the signature excerpt and rebases their byte offsets. Conversion parses each documentation block once for release checks and publication.
- The linker checks independent declaration batches in parallel and merges their diagnostics in source order. It skips building inheritance tables when no documentation needs inheritance. Trimming consumes the model when the full version has no remaining readers.
- Fresh large publications encode declaration families in bounded batches and publish their chunks with one directory rename. Existing publications keep collision checks. The manifest is written last.
- Chunk packing and the HTTP indexes share the canonical symbol positions. Graindoc encodes exports and diagnostics while packing declaration chunks, then copies those byte ranges into compact views wherever the wire format needs a full row. The metadata digest continues from the already hashed prefix. Prefetch planning records every matching export row, including unresolved aliases, so route generation can reuse the normalized paths. Scoped views renumber their own rows. Route workers share references discovered for each declaration and track visited rows independently.

### Discord and date-fns generation

The [benchmark](../benchmarks/README.md#discord-full-generation) alternates five new CLI processes per build on macOS arm64 with installed dependencies, warm OS file caches, fresh output directories and no model cache. Elapsed time includes startup, semantic diagnostics, documentation, linking, trimming, full HTTP indexes, writes and teardown. It excludes dependency downloads and verification. The baseline uses main at `a0fd831` with TypeScript 7.1.2. Previous is the saved pre-integration throughput binary. All three native builds use tsrs 7.1.0.

The first four timing columns show median milliseconds. The last two columns cover the tuned build including ten additional standalone runs per package. The [samples and hashes](../benchmarks/results/discord-tsrs.json) include stage timings and peak resident memory.

| Package | Main | Previous | Release | Tuned | Worst tuned | Under 300 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| discord-api-types@0.38.62 | 2250.0 | 281.4 | 288.9 | 272.9 | 283.3 | 15/15 |
| discord.js@14.16.3 | 2675.6 | 271.8 | 276.4 | 277.8 | 338.7 | 13/15 |
| date-fns@4.4.0 | 1141.5 | 165.2 | 164.7 | 162.7 | 195.7 | 15/15 |

Each workload includes referenced declarations. Discord API Types covers 31 public entry points. The discord.js checkout includes seven bundled dependencies and source JSDoc at beta visibility. date-fns covers the public ESM root and all 739 named import routes. All three match the baseline declaration, metadata and route hashes. The compiler can vary in its diagnostics across runs, so the benchmark records both diagnostic and complete publication hashes separately.

Chunk writers pull from a shared bounded queue. A slow write leaves the other writers free to take the next chunk. The encoder assigns ordinals before dispatch, so disk completion order cannot change the index. The manifest still waits for all writers. The 300 ms target is a performance goal, not a latency guarantee.

## Findings and changes

The TypeScript bridge spent most of its time traversing declarations and making synchronous semantic queries to the Go compiler. In the TypeScript declaration workload, traversal took 1,386 ms in the baseline profile. An initial [Node sampling profile](../benchmarks/results/typescript-cpu-profile.json) also showed substantial time blocked in synchronous transport reads. This identifies a round-trip cost; it is not a profile of the Go compiler's internal CPU work.

The adapter now batches inherited-member type queries in groups of at most 256 and caches their results by both symbol and enclosing declaration. It also reuses semantic type rendering within a single declaration. Scope remains part of the cache boundary: `Base<string>` and `Base<number>` must produce different inherited signatures. Caches belong to one compiler session and are discarded afterward.

For the TypeScript workload, type-to-string calls fell from 13,268 to 6,119. Traversal fell to 970 ms in the separate candidate profile. These are single instrumented observations; the end-to-end results below use uninstrumented repeated runs.

The linker algorithm itself was comparatively small: about 81–84 ms for the combined models and 197 ms when serialized targets were cleared to force symbolic resolution. Reading and writing models dominated the CLI command. The optimization therefore uses slice-based JSON parsing for files up to 64 MiB and reuses one input buffer across all models in a link job. Larger files retain streaming deserialization. Resolution semantics and pretty-printed output are unchanged.

The buffer is a measured memory tradeoff. An initial per-file allocation approach raised peak RSS to about 386 MiB. Reusing the allocation reduced the final combined-link peak to 322 MiB, compared with the baseline's 272 MiB. The threshold bounds the input-buffer strategy, not total model memory.

## Results

Five alternating before/after rounds, after one first-observed run per variant. Every invocation starts a fresh process. OS caches remain warm; there is no persistent extraction-result cache. Profiling runs are separate. Times include extraction, linking, serialization, process startup, and output writing for extraction commands; link commands load identical pre-generated models.

| Workload | Symbols | Before median | After median | Time reduction | Peak RSS before → after |
| --- | ---: | ---: | ---: | ---: | ---: |
| Discord.js 14.16.3 | 4,750 | 1,811 ms | 1,616 ms | 10.7% | 320 → 317 MiB |
| Discord API Types 0.38.54, v10 entry | 5,239 | 867 ms | 849 ms | 2.1% | 217 → 217 MiB |
| TypeScript 5.9.3 declarations | 6,925 | 1,877 ms | 1,520 ms | 19.0% | 337 → 320 MiB |
| Combined models | 16,914 | 815 ms | 626 ms | 23.1% | 272 → 322 MiB |
| Combined, symbolic-resolution stress case | 16,914 | 928 ms | 746 ms | 19.6% | 272 → 318 MiB |

Discord API Types is effectively unchanged at this sample size. The larger gains occur in workloads with many inherited members and repeated instantiated types. The linker command improved through input parsing; the core reference-resolution algorithm did not get faster.

All measured outputs, including the separate profiling runs, matched their corresponding baseline byte-for-byte. Full extraction diagnostics were preserved. The standalone link runs map existing compiler errors to warnings through the normal message configuration so they can complete; they do not remove diagnostic messages. The symbolic-resolution case is a derived stress workload, not an ordinary extraction run.

The compiler used for extraction was the workspace's TypeScript 7.1.1 RC Go API, including when extracting the TypeScript 5.9.3 package. The package versions above are local benchmark inputs, not recommendations about current releases. RSS is the OS maximum process resident set, not the simultaneous sum of the Rust, Node, and Go processes. These results do not establish large-monorepo scaling or cold-disk latency.

## Reproduction and validation

[Benchmark instructions](../benchmarks/README.md#typescript-extraction-and-linker-benchmark) describe workload files, binary snapshots, stage timing, and Node sampling. [Raw results](../benchmarks/results/typescript-engine.json) include individual samples, first-observed runs, binary and output hashes, package entry hashes, memory measurements, and separate stage profiles.

Set `GRAIN_PROFILE=1` to emit stage records on stderr without changing the model. Timings include nested stages, so parent and child values must not be summed. Query times include transport and compiler work. The opt-in profiler does not add a runtime dependency.

The new conformance check crosses a 256-query batch boundary with 300 inherited fields, checks distinct generic instantiations and overloads, and repeats extraction after a source edit. The same check also passes with the JavaScript TypeScript 5.9.3 compiler fallback. A Rust test verifies that buffered and streaming JSON reads preserve escaped Unicode and reject trailing data.

Final validation passed 112/112 conformance checks, 38 Rust tests, formatting, and strict workspace Clippy. Reopening the combined 114 MiB model exercised the production streaming fallback and preserved byte-identical linked output. See the [conformance record](../benchmarks/results/typescript-engine-conformance.json).

## Remaining costs

Compiler traversal and semantic transport remain the largest extraction costs. Pretty JSON serialization is now the largest measured stage of the combined link command, at about 300 ms. A more compact interchange format, persistent compiler sessions, and additional linker caching would require separate compatibility, lifecycle, and scaling evidence. None are claimed by this change.

The subsequent [serialization pass](json-serialization.md) addresses the measured JSON write cost while preserving the existing pretty format and streaming buffer.
