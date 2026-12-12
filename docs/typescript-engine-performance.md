# TypeScript extraction and linker profiling

Measured locally on Apple Silicon on 2026-12-11. The optimizations apply to the headless extraction and model-loading paths; no site generator is involved.

This records the initial optimization pass. The subsequent [linker memory follow-up](linker-memory.md) reduces the combined-link peak from 322 MiB to 247 MiB while retaining the speed improvement.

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
