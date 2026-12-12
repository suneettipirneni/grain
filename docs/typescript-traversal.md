# TypeScript traversal and compiler transport

Measured locally on Apple Silicon on 2026-12-11, after the earlier linker-memory and JSON-serialization changes. This pass improves fresh TypeScript extraction. Peak memory is effectively flat on the original three-package corpus, but an isolated TypeScript package copy uses 5–10 MiB more. It does not introduce a persistent compiler session or change the language-neutral model.

This is the historical traversal pass. The subsequent [allocation follow-up](typescript-allocation.md) reduces memory in that isolated fixture and makes inherited string batching viable after changing the bridge's output buffering.

## Retained changes

The native adapter batches inherited method-signature, parameter-type, and return-type queries. Inherited members are processed in windows of 64; compiler requests are grouped in batches of at most 256. Signature caches include the signature kind, symbol-type caches include the enclosing declaration, and all caches belong to one program. Event-map property types are also batched. The JavaScript compiler fallback continues to use its ordinary synchronous queries.

Only actual methods request call signatures. Function-valued properties and accessors retain their property rendering without fetching unused call signatures. Rendering and reference discovery keep their original order, preserving symbol identity, overload order, and links.

Symbol prefetching retains identifiers, private identifiers, computed names, literal declaration names, and module specifiers. Other string/numeric literals use on-demand lookup if needed. Identifiers were useful: 82–91% of prefetched identifier locations were consumed in these workloads. By contrast, the TypeScript workload queried 1,416 string/numeric literals and consumed only two. Its literal prefetch now queries those two. The adapter still walks each prepared file; this is narrower semantic prefetching, not lazy AST extraction.

## End-to-end results

Nine alternating uninstrumented rounds after a first-observed run per variant; five separate profiling rounds. Every invocation starts a fresh process, with OS caches retained. No concurrent build or benchmark ran during measurements. Both binaries include the same opt-in profiling support, disabled during timing/RSS runs. Every output, including profiling runs, matched its baseline byte-for-byte.

| Workload | Symbols | Before median | After median | Time reduction | Peak RSS before → after |
| --- | ---: | ---: | ---: | ---: | ---: |
| Discord.js 14.16.3 | 4,750 | 1,627 ms | 1,491 ms | 8.4% | 317.47 → 316.61 MiB |
| Discord API Types 0.38.54, v10 | 5,239 | 849 ms | 833 ms | 1.9% | 217.20 → 216.67 MiB |
| TypeScript 5.9.3 declarations | 6,925 | 1,491 ms | 1,397 ms | 6.3% | 319.77 → 321.05 MiB |

Discord API Types is effectively unchanged at this sample size. Peak memory differences are within 1.3 MiB, or 0.5%; this is not a claim of mathematically zero growth. RSS is the OS maximum process resident set, not the simultaneous sum of Rust, Node, and Go memory. The compiler was the workspace's TypeScript 7.1.1 RC native API; the package versions above identify inputs, not recommended releases.

[Raw results](../benchmarks/results/typescript-traversal.json) include all samples, binary/input/output hashes, diagnostics counts, and profiling rounds. No diagnostics were suppressed or rewritten during extraction.

## Where the time went

`GRAIN_PROFILE=1` now enables the compiler API's transport/server timing collection. The `ts.native.*` records count real transport requests, including batches, rather than logical checker calls or cache hits. They also report transfer bytes and AST fetch/materialization counts. The estimated transport overhead is round-trip time minus server processing time; these are wall-time measurements, not CPU profiles. Remaining traversal time includes client traversal, AST materialization, marshalling, and model construction. Nested stages must not be summed.

Medians from the five separate profiling rounds:

| Workload | Traversal before → after | Native requests before → after | Server time before → after | Estimated transport overhead before → after |
| --- | ---: | ---: | ---: | ---: |
| Discord.js | 1,062 → 998 ms | 15,688 → 11,344 | 235 → 229 ms | 360 → 288 ms |
| Discord API Types | 484 → 477 ms | 3,015 → 2,768 | 69 → 68 ms | 101 → 98 ms |
| TypeScript | 1,014 → 862 ms | 13,596 → 8,907 | 193 → 170 ms | 339 → 248 ms |

The TypeScript and Discord.js workloads make 34.5% and 27.7% fewer traversal requests, respectively. End-to-end gains are smaller because extraction also includes program creation, diagnostics, conversion, linking, and serialization. Instrumented stage medians and uninstrumented command medians come from different runs.

## Rejected string-rendering experiment

Batching `typeToString` reduced traversal further, but increased peak RSS by 27.2 MiB on the TypeScript package and 9.8 MiB on Discord.js. Smaller rendering batches and copied string results did not remove the increase in follow-up bridge experiments. That approach was removed. The [rejected experiment's CLI measurements](../benchmarks/results/typescript-traversal-string-experiment.json) are retained separately and do not describe the current implementation.

Type rendering remains on demand, with the existing per-declaration semantic-expression reuse. It accounts for about 176–177 ms in the final TypeScript and Discord.js profiles. Reducing that cost without increasing memory remains a useful next investigation; these measurements do not establish the cause of the rejected experiment's extra memory.

## Declaration-edit check and memory limitation

The source-edit harness copies TypeScript's manifest and `lib` directory, measures that original copy, then adds `readonly grainBenchmarkEdit?: string` to the exported `Node` interface. Five alternating timing rounds and three separate profiling rounds run in each state. Both binaries produce identical output within each state; the edited model changes from 6,925 to 6,926 symbols and exposes the new member in both variants. Compiler diagnostics remain at 130. The original package is unchanged.

| Isolated fixture state | Before median | After median | Peak RSS before → after |
| --- | ---: | ---: | ---: |
| Original copy | 1,568 ms | 1,421 ms | 310.58 → 320.94 MiB |
| One declaration edited | 1,475 ms | 1,398 ms | 316.45 → 321.92 MiB |

The isolated copy's baseline RSS is lower than the original-package baseline, while candidate RSS remains around 321 MiB. Its measured increases are 10.36 MiB before the edit and 5.47 MiB afterward. This means the change is **not uniformly memory-neutral across input layouts**. The measurements do not establish the cause of that difference. The larger string-batching experiment was rejected, but this smaller remaining memory tradeoff is retained and reported explicitly.

These are fresh extractions after an edit, not incremental rebuilds. See the [raw edit results](../benchmarks/results/typescript-source-edit.json), including both states, all samples, input/output hashes, edit text, and explicit edit-observation checks.

## Validation

The final release binary passed [113/113 conformance checks](../benchmarks/results/typescript-traversal-conformance.json), 44 Rust tests, formatting, and strict workspace Clippy. The new fixture covers 300 distinct fields, 300 methods, 300 overloads of one method, and 300 tuple-valued events. It crosses native batch boundaries and member windows, checks private-member exclusion and generic constraints/defaults, distinguishes generic scopes, and repeats extraction after changing a declaration. Both TypeScript engine checks also pass with the JavaScript TypeScript 5.9.3 fallback.

All timing and edit results identify the same final release-binary hash. Exact model parity was checked on every measured and profiled extraction in each workload/state.

## Reproduction

Build the release CLI and retain a baseline binary before applying changes. Use the same workload manifest for both:

```sh
python3 benchmarks/typescript-engine.py \
  --before /path/to/baseline-grain --after target/release/grain \
  --workloads /path/to/workloads.json --extract-only \
  --runs 9 --profile-runs 5 \
  --output benchmarks/results/typescript-traversal.json
```

The [benchmark instructions](../benchmarks/README.md#typescript-extraction-and-linker-benchmark) describe workload fields, profiling records, and the isolated source-edit harness. These local results do not establish cold-disk latency or large-monorepo scaling.
