# TypeScript extraction sessions

`grain-extractor-typescript` now exposes a caller-owned `TypeScriptSession`. It is independent of the linker, renderer, site generator, and watch service. One-shot extraction still constructs a fresh program.

```rust,ignore
use grain_extractor_typescript::{TypeScriptOptions, TypeScriptSession};

let mut session = TypeScriptSession::new(TypeScriptOptions {
    manifest: "package.json".into(),
    entry: None,
    tsconfig: None,
    typescript: Some("node_modules/grain-typescript".into()),
    bundle: vec![],
    entry_points: vec![],
})?;
let first = session.extract()?;
let next = session.extract()?;
assert!(next.reused);
// first.extraction and next.extraction share the same Arc<Extraction>.
// Reading an unchanged result does not decode or clone the package model.
session.close();
```

## Native sessions

Build with the `tsrs` feature and set `typescript: None` in the example above to run entirely in process. Set `GRAIN_TYPESCRIPT_BACKEND=tsrs` to select the native compiler explicitly even if an existing configuration includes a compiler path.

A native session retains one immutable result plus the observed filesystem values, including SHA-256 digests of file contents. It rechecks the reads, directory listings, file kinds, symlink resolutions, and unsuccessful probes before returning the same allocation. The compiler's bundled libraries are part of the executable. Changing a declaration, configuration, dependency, map or resolution input triggers a fresh extraction. `refresh()` forces this rebuild and `close()` discards the observations and result. Compiler handles never outlive an extraction, so `compiler_reused` stays false even when `reused` is true. Native sessions do not perform per-symbol updates or experimental prose patching.

## Bridge sessions

The bridge requires an explicit compiler path. Paths are anchored when the session is created; options are fixed for its lifetime. Create another session to use different options. `refresh()` bypasses result reuse while retaining the compiler when possible. `close()` releases the session's result and compiler; the next call starts again. Dropping a session also shuts down and reaps its worker. Results may outlive the session through `Arc`; callers own the memory cost of retaining old results.

### Reuse and invalidation

A worker observes Node filesystem operations and native compiler filesystem callbacks, including unsuccessful file/directory probes, directory listings, realpaths, source maps, configuration, and dependency reads. Before reuse it verifies content hashes, existence, and resolution observations. Source-file content does not rely on timestamps. Compiler package contents, the native executable, relevant platform-package candidates, and ancestor manifests/lockfiles are also checked. There is no filesystem watcher requirement and no persistent cache to corrupt or migrate.

Node's `require.resolve` caches are opaque. Inherited TSDoc configuration gets separate resolution guards covering candidate package trees and symlinks; changed guards restart the worker. Package trees exclude nested `node_modules` except explicitly addressed legacy-main/subpath targets. Package `#imports` configuration references conservatively disable reuse and require another worker. Incomplete discovery or unstable/unreadable observations disable result reuse and require a clean worker on the next request.

Each session retains one result and one worker. Calls require `&mut self`; independent sessions can be owned by separate callers. There is no global package cache or daemon. Errors discard retained state; a subsequent call starts a new worker. Workers recycle after 32 actual extractions; unchanged hits do not count toward this limit. This bounds worker lifetime by work count, **not by a hard byte limit**. It does not cap memory retained by callers or by one unusually large extraction.

### Worker lifetime

The native TypeScript API and its Go process stay alive between requests. Each extraction disposes its snapshot after materializing the plain output. After an edit, filesystem caches are invalidated and a new complete program/checker is created. The JavaScript compiler fallback retains its loaded compiler module and creates a fresh program. Binding, symbol/type, scanner, and profiling state is scoped or reset per request. This implementation does **not** claim affected-file or affected-symbol extraction, targeted snapshot updates, or incremental linking.

Fresh one-shot extraction still closes the native compiler before serializing the envelope. Session mode deliberately retains it for the next request. The worker streams the existing plain JSON envelope using the bounded staging writer. The parent retains the immutable extraction and reuses a response buffer with capacity up to 64 MiB; larger responses are supported but their scratch allocation is released before the next frame. Serialized output is not a second result cache.

## Validation and measurements

The Rust session tests compare package bytes against a separate fresh extractor across source edits with restored mtimes, shared dependencies, strictness and extended configs, missing-file creation/deletion, lockfiles, malformed configs, symlink retargeting, package entry changes, source maps, inherited TSDoc configs, toolchain changes, worker death, explicit closure, and worker recycling. The same suite runs against the native compiler and JavaScript fallback. A separate probe test covers symlink target-kind changes and deterministic file-creation races during existence, stat, listing, and failed-read probes.

The benchmark harness writes unlinked package output outside timed extraction. Every result must exactly match fresh extraction. These are extraction-API timings, **not** CLI/linker or renderer timings. OS caches are warm/uncontrolled; a cold session means a new compiler worker, not a cold disk. Memory diagnostics run separately and sample the Rust/Node/Go process tree at request boundaries without forced GC; they do not measure peak RSS. Fresh-reference validation runs in a separate Rust client so its allocations are excluded from the measured session tree.

See [the benchmark instructions](../benchmarks/README.md#typescript-incremental-extraction) for reproduction. Measurements and limitations are recorded with their raw samples in `benchmarks/results/typescript-incremental-*.json`.

### Measured extraction API latency

Five runs on the local Apple Silicon machine using the native TypeScript 7.1.1-rc compiler, with every output hash checked. The larger declaration inputs include discord-api-types 0.38.54 and TypeScript 5.9.3:

| Package | Fresh extractor | New session | Unchanged result | Forced session extraction |
| --- | ---: | ---: | ---: | ---: |
| discordjs | 1,271 ms | 1,709 ms | 127 ms | 1,422 ms |
| discord-api-types | 725 ms | 867 ms | 52 ms | 698 ms |
| typescript | 1,066 ms | 1,242 ms | 50 ms | 1,011 ms |

Unchanged results are about **10–21× faster** on these packages. A new session
costs more than fresh extraction because it establishes and verifies the input
observations. Retaining the compiler alone does not guarantee faster rebuilds:
Discord.js forced extraction remains slower with verification enabled.

In isolated real edits, TypeScript's `Node` member edit takes **1,008 ms** in the
session versus **1,061 ms** fresh (about 5% faster). Editing the shared Collection
dependency takes **1,416 ms** versus **1,391 ms** fresh (about 2% slower). Subsequent
unchanged calls take **44 ms** and **66 ms**, respectively. The shared edit reaches
inherited members in the dependent package. These results support unchanged-result
reuse; they do not establish an edited-build speedup across packages.

Raw evidence: [latency samples](../benchmarks/results/typescript-incremental-performance.json),
[edit samples and parity](../benchmarks/results/typescript-incremental-edits.json), and
[115/115 conformance checks](../benchmarks/results/typescript-incremental-conformance.json).
The workspace tests pass 48/48, including the four session tests; those session
tests also pass against the JavaScript TypeScript 5.9.3 fallback. Formatting and
strict workspace Clippy pass.

### Repeated-edit memory and cleanup

A separate diagnostic run makes **66 unique edits per workload**. Every edited
result matches a fresh compiler, every following unchanged call reuses it, and
the original source checkouts remain unchanged. Both workloads cross worker
recycling boundaries before edits 32 and 64 (the initial extraction counts toward the limit),
and all observed compiler descendants exit after session closure.

| Workload | Minimum sampled tree RSS | Maximum sampled tree RSS |
| --- | ---: | ---: |
| TypeScript declaration edit | 579 MiB | 1,045 MiB |
| Shared Collection dependency edit | 714 MiB | 963 MiB |

These are simultaneous Rust + Node + Go RSS samples at request boundaries,
**not peak RSS or live-allocation measurements**. The fresh-reference compiler
runs under another Rust client and is excluded from the measured tree. No forced
GC is used. Runtime/allocator residency varies; worker recycling does not impose
a hard memory cap on the Rust caller. This run establishes output parity and
cleanup across repeated edits, not a universal leak-free or flat-memory claim.

Persistent sessions trade resident memory for reuse. Keep the number of live
sessions appropriate to the host and close idle sessions; callers retaining old
`Arc<Extraction>` values retain those models too. The measurements do not claim
lower memory than fresh CLI extraction. See the [full memory samples and process
lifetimes](../benchmarks/results/typescript-incremental-memory.json).

The [validation manifest](../benchmarks/results/typescript-incremental-validation.json) records final binary hashes and check counts.

## Experimental reuse after prose edits

Set `GRAIN_EXPERIMENTAL_PROSE_REUSE=1` before creating a session to try this path with the native compiler and a single declaration entry point. It covers fixed-width edits to plain, single-line JSDoc attached to top-level declarations. A digest verifies all other source text and the compiler's source-file list. The session also verifies the inputs observed by the original traversal. The compiler rebuilds the program and diagnostics, then sends the changed documentation to Rust. Rust applies the patch to the previous compiler response and runs the same model conversion used by full extraction.

Type changes, source shifts, configuration or dependency changes, and ambiguous comments fall back to full traversal. The prototype keeps at most 256 comment ranges and uses the session's existing response buffer for the baseline. A worker restart or a response exceeding the buffer retention limit requires a new full extraction.

Three live session profiles per structural edit showed median export traversal of 663 ms for the TypeScript declaration edit and 789 ms for the shared Collection dependency edit. Program creation and diagnostics took 132 ms and 350 ms, respectively. With prose reuse enabled, profiling confirmed that supported edits skip traversal and continue to run the compiler and Rust conversion.

Over five uninstrumented edits per mode, changing one leading JSDoc comment in an isolated TypeScript declaration fixture took 343 ms with prose reuse enabled and 983 ms with it disabled. The shared dependency edit continued to traverse the package and took about 1.4 s in both modes. Every model matched fresh extraction byte for byte.

In a separate 40-edit run per mode, the median per-edit sampled peak RSS across Rust, Node, and Go fell from 805 to 740 MiB. The highest sampled value fell from 1,071 to 855 MiB. The measurement samples the process tree roughly every 50 ms and at request completion, so short spikes may escape sampling. Both runs crossed a worker recycle and all observed workers exited. [Profiles, parity hashes, and memory samples](../benchmarks/results/typescript-prose-reuse.json)
