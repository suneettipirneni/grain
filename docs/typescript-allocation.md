# TypeScript allocation profiling and buffered compiler output

This follows the [traversal optimization](typescript-traversal.md). The baseline already includes that pass's signature batching and the earlier Rust JSON optimizations. The changes here affect the compiler adapter and its Node-to-Rust handoff; consumers keep the same language-neutral model and choose their own framework.

## Findings

The initial diagnostics compared the older adapter, the previous traversal pass, and its rejected type-string batching experiment. After diagnostic Node garbage collection, live traversal heaps were all approximately 65 MiB. Their natural-GC heap occupancy and RSS differed much more. This points to temporary allocation and collection timing as a substantial contributor, rather than a comparably large increase in retained model data. It is not a general proof that a long-lived compiler session cannot leak.

Node allocation sampling, including collected objects, attributed approximately 28 MiB to constructing scanners in the TypeScript declaration workload. Reusing a scanner reduced traversal allocations from roughly 353 MiB to 321 MiB in the scanner-only diagnostic, but did little for the uninstrumented bridge's peak memory on its own.

The largest late peak occurred during output: a roughly 14 MiB bridge JSON payload added about 72 MiB of Node RSS while the package-sized JSON string and output buffers were materialized. Changing that handoff provided enough headroom to retain the faster inherited type-string batching.

The [initial allocation diagnostics](../benchmarks/results/typescript-allocations.json), [isolated bridge experiments](../benchmarks/results/typescript-allocation-experiments.json), and [final Node/Go diagnostics](../benchmarks/results/typescript-allocation-final-memory.json) are recorded separately from CLI performance results. The experiments' `older`, `current`, `strings`, and `scanner` labels identify historical/intermediate implementations, not four production modes. Heap sampling and forced GC affect behavior and must not be used as runtime/RSS benchmarks.

## Implementation

- One semantic scanner belongs to each extraction. Reference-discovery callbacks finish before it is borrowed; scanning itself is synchronous. Text and comment-directive state are cleared afterward. This preserves recursive declaration collection, Unicode offsets, and scope-specific references.
- Inherited type strings are requested in batches of at most 256, within the existing 64-member processing windows. The text cache belongs to one declaration and uses that declaration's scope and format flags. Consumed text entries are removed; semantic-reference discovery stays in its original order.
- The bridge serializes top-level arrays one item at a time using native `JSON.stringify`. A 64K-character staging threshold amortizes writes. It handles short writes, interrupted writes, and nonblocking-pipe backpressure without assembling a package-sized output string. Error propagation and the compact JSON bytes are preserved.
- Diagnostics and source spans are materialized before the Go compiler is closed. The remaining envelope is plain data, so a slow reader no longer keeps the compiler alive during output. Cleanup is idempotent and still runs on failure.

The writer's temporary serialization memory is bounded by the staging area plus the largest array item or scalar, not by a universal 64 KiB cap. The complete extracted model is still built in memory. This is buffered output, not a streaming AST/model extractor. The fresh extraction path uses no forced GC, inspector hooks, persistent session, or extraction-result cache. The subsequent opt-in [session API](typescript-incremental.md) adds compiler-process and unchanged-result reuse with its own invalidation and lifecycle checks.

## Measurement method

Performance runs use fresh CLI processes and retained OS caches, alternating baseline and candidate after a first-observed run. Each measured and separately profiled output must match its baseline byte-for-byte. There are no concurrent builds or benchmarks during timing runs. The compiler is the installed native TypeScript 7.1.1 RC API; versions attached to workloads identify local input packages.

CLI peak RSS is the OS process maximum, not the simultaneous sum of Rust, Node, and Go memory. Separate diagnostics sample the Node/Go process tree and save Go heap profiles. Sampling can miss short overlapping peaks, and instrumented heap profiles change GC behavior, so this report makes no percentage claim about aggregate process-tree memory. Go memory remains separately visible in the diagnostic records rather than being attributed to Node.

## Final CLI results

Five alternating uninstrumented rounds after warmup; three separate profiling rounds for the original corpus. All results below use the final binary, including early compiler teardown.

| Package | Before median | After median | Time reduction | Reported peak RSS before → after |
| --- | ---: | ---: | ---: | ---: |
| Discord.js 14.16.3 | 1,627 ms | 1,587 ms | 2.5% | 316.36 → 269.78 MiB |
| Discord API Types 0.38.54 | 818 ms | 814 ms | 0.5% | 217.14 → 190.23 MiB |
| TypeScript 5.9.3 declarations | 1,378 ms | 1,221 ms | 11.4% | 320.77 → 278.81 MiB |

The TypeScript improvement is substantial in this sample; Discord.js timing was more variable, and Discord API Types is effectively unchanged. Peak RSS falls by 27–47 MiB on these three workloads. Node dominates their peaks, and the separate Node measurements corroborate the direction of the memory reduction. See [all samples and output hashes](../benchmarks/results/typescript-allocation-performance.json).

The final TypeScript diagnostics put the live traversal heap at 64.8–64.9 MiB for both variants after forced Node GC. Sampled traversal allocations average roughly 352 MiB before and 328 MiB after. These diagnostic estimates support lower allocation churn; they are not substitutes for the uninstrumented CLI measurements.

## Broader workspace and edit validation

Nine additional built packages from the local discord.js monorepo were measured with five alternating rounds and one separate profiling round. Together with Discord.js and the two dependency workloads above, the corpus contains **12 packages, 20,649 symbols, and 166.2 MiB of input models**. This includes ten built workspace packages, not every package in that checkout.

| Additional package | Before → after median | Reported peak RSS before → after |
| --- | ---: | ---: |
| Structures | 858 → 804 ms | 204.45 → 172.16 MiB |
| Builders | 1,052 → 1,035 ms | 245.64 → 213.81 MiB |
| REST | 308 → 303 ms | 107.06 → 107.25 MiB |
| WebSocket | 328 → 322 ms | 107.56 → 107.69 MiB |
| Collection | 168 → 169 ms | 76.44 → 75.84 MiB |
| Util | 239 → 236 ms | 70.53 → 98.86 MiB* |
| Formatters | 224 → 223 ms | 83.11 → 82.80 MiB |
| API Extractor Model | 377 → 364 ms | 100.48 → 99.03 MiB |
| Docgen | 122 → 122 ms | 67.20 → 67.30 MiB |

Most small-package timing differences are effectively flat at this sample size. Structures improves by 6.4%; Structures and Builders save about 32 MiB of reported peak RSS. All extraction outputs match exactly. See the [workspace samples](../benchmarks/results/typescript-allocation-workspace.json).

**The Util RSS row is not a comparable per-process memory reading.** The native API unreferences its Go child; depending on when that child is reaped, `/usr/bin/time` can omit it from CLI resource accounting. Separate diagnostics show approximately 71 MiB of Node RSS in both variants and a Go process in both. Repeating the ordinary CLI measurement reported roughly 99 MiB for both; a diagnostic-only preload that waits for child reaping reported medians of 99.73 and 100.38 MiB. We retain the original anomaly in the raw results but exclude it from optimization memory claims. See [separate Util measurements](../benchmarks/results/typescript-allocation-util-memory.json) and the [child-accounting control, including its preload source](../benchmarks/results/typescript-child-accounting.json). This limitation matters most when Go dominates the small workload's memory.

Linking all twelve models also preserves exact output. Its five-round medians are 692 → 684 ms and 318.47 → 318.23 MiB, effectively unchanged as expected for an extraction-only optimization. [Combined-link results](../benchmarks/results/typescript-allocation-linking.json) identify the exact input hashes; existing compiler diagnostics are mapped to warnings only for these standalone link checks.

The previously regressing isolated TypeScript copy now measures:

| Fixture state | Before → after median | Peak RSS before → after |
| --- | ---: | ---: |
| Original copy | 1,354 → 1,220 ms | 321.30 → 276.89 MiB |
| One `Node` member added | 1,353 → 1,226 ms | 322.77 → 278.20 MiB |

Both binaries observe the edit and agree byte-for-byte within each state; the original package stays untouched. These are fresh processes, not incremental builds. See the [edit benchmark](../benchmarks/results/typescript-allocation-source-edit.json).

A separate [shared-dependency edit check](../benchmarks/results/typescript-dependency-edit.json) copies Collection and Discord.js declarations into an isolated fixture. Adding a member to `Collection` appears in `LimitedCollection`'s inherited API, and linking resolves it to the new dependency symbol. Both extraction and linked outputs match between variants before and after the edit. External package files remain read-only.

## Validation

The final binary passed [115/115 conformance checks](../benchmarks/results/typescript-allocation-conformance.json), 44 Rust tests, formatting, and strict workspace Clippy. The four targeted TypeScript engine checks also pass with JavaScript TypeScript 5.9.3. Coverage includes distinct generic scopes, large overload/event batches, source edits, Unicode reference spans, scanner state reuse, native JSON byte parity, short writes, interrupted writes, backpressure, and output failures.

All final CLI performance, workspace, edit, dependency-edit, and linking records identify the same release-binary hash. Final allocation diagnostics identify the matching compiler source hashes.

## Reproduction

Use `benchmarks/typescript-engine.py --extract-only` for the package comparison and `benchmarks/typescript-source-edit.py` for the isolated declaration-edit benchmark. The [benchmark instructions](../benchmarks/README.md#typescript-allocation-diagnostics) describe Node/Go allocation profiling and the isolated shared-dependency edit check. Keep a baseline binary and its compiler source directory before applying changes.

These local workloads broaden coverage, but do not establish cold-disk performance, incremental rebuild latency, or arbitrary large-monorepo scaling.
