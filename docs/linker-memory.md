# Linker memory follow-up

The linker now uses less peak memory than the original streaming-parser baseline while retaining the faster model-loading path. The change compacts selected model collections during deserialization; it does not discard model data, change JSON, or alter reference resolution.

## Measured cause

The 16,914-symbol corpus retained approximately 97 MiB of unused vector element storage after parsing. Many reference lists contained one element but had capacity for four. The largest measured categories were type-expression references (27.9 MiB spare), signature excerpt references (17.7 MiB), documentation nodes (12.9 MiB), reference paths (10.4 MiB), and declaration-wide signature references (5.3 MiB).

These are structural capacity measurements, not allocator or RSS estimates. They exclude string backing allocations and extension payloads. The `grain-model` [capacity example](../crates/model/examples/capacity.rs) makes the inspection reproducible.

After the change, measured spare vector storage fell from 97.0 MiB to 22.8 MiB. Vector and element counts stayed identical. The [before/after capacity record](../benchmarks/results/linker-capacity.json) contains the per-field breakdown.

Selected reference and documentation vectors now allocate singleton lists exactly and trim excess capacity from longer parsed lists. Empty lists allocate nothing. This happens while constructing each field, rather than in a whole-model cleanup after peak memory has already occurred. Public Rust field types remain `Vec<T>`, with the same defaults, element order, duplicates, and JSON representation.

The existing fast JSON reader and its reusable input buffer are unchanged. Files larger than 64 MiB still use the streaming parser. No additional dependency, unsafe code, memory mapping, or new file format is required.

## Results

Nine measured rounds per variant and workload, with rotating/reversed order, fresh processes, and warm OS caches. First-observed and separate instrumented runs are excluded from medians. All runs use identical input files and require exact output-hash parity.

| Workload | Variant | Median wall time | Median peak RSS |
| --- | --- | ---: | ---: |
| Combined, 16,914 symbols | Original streaming reader | 835 ms | 272 MiB |
| Combined | Previous fast reader | 627 ms | 322 MiB |
| Combined | Compact model collections | 607 ms | 247 MiB |
| Symbolic-resolution stress case | Original streaming reader | 930 ms | 272 MiB |
| Symbolic-resolution stress case | Previous fast reader | 733 ms | 318 MiB |
| Symbolic-resolution stress case | Compact model collections | 726 ms | 243 MiB |
| One 114 MiB model, streaming path | Original streaming reader | 827 ms | 272 MiB |
| One 114 MiB model, streaming path | Previous fast reader | 822 ms | 272 MiB |
| One 114 MiB model, streaming path | Compact model collections | 826 ms | 197 MiB |

Combined-link memory fell by approximately 23% relative to the previous fast reader, and is about 9% below the original baseline. The speed improvement is retained: 607 ms versus the original 835 ms. The small timing differences between the previous fast reader and this change should not be generalized beyond these local measurements; the streaming case is effectively unchanged in time.

The inputs are the same Discord.js 14.16.3, Discord API Types 0.38.54, and TypeScript 5.9.3 models used in the [earlier profiling pass](typescript-engine-performance.md). The symbolic-resolution stress case clears serialized reference targets. The message policy preserves compiler diagnostic text but maps existing compiler errors to warnings for the benchmark's link commands.

RSS is the OS maximum resident set of the linker process, not total system memory. These measurements are local Apple Silicon results with warm filesystem caches. They do not establish a fixed memory reduction for every model shape, or performance of mutation-heavy consumers that repeatedly grow these vectors.

## Reproduction and checks

See [benchmark instructions](../benchmarks/README.md#linker-memory-comparison), [raw samples and hashes](../benchmarks/results/linker-memory.json), and the [collection deserializer](../crates/model/src/collections.rs).

Every benchmark invocation, including separate profile runs, produced byte-identical output across all three variants. Fresh extraction of the three larger TypeScript packages also matched the saved baseline models. Targeted tests cover collection lengths around allocation boundaries, Unicode/escaped text, ordering, duplicates, omitted defaults, and rejection of malformed or incorrectly typed input.

Final validation passed [112/112 conformance checks](../benchmarks/results/linker-memory-conformance.json), 40 Rust tests, formatting, and strict workspace Clippy. The release binary's hash matches the measured candidate.
