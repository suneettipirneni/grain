# Extraction engine performance

Graindoc's active focus is a headless documentation engine: compiler-backed extraction, dependency resolution, a language-neutral model, and reliable cross-package links. Consumers choose their own framework, routes, styling, and static generation. The existing site generator remains an optional experimental consumer.

## Rust compiler reuse

Previously, each Rust extraction created and discarded a temporary Cargo target directory. Repeated calls therefore rebuilt dependency compiler artifacts. The Rust adapter now uses `<cargo target_directory>/grain-rustdoc`, including when invoked directly through `graindoc extract` or through the library. Cargo owns source, dependency, feature, and compiler invalidation. This is compiler artifact reuse; Graindoc still resolves, reads, converts, links, and serializes the model on each CLI invocation.

The adapter holds a process lock until the generated JSON has been read, preventing another extraction from overwriting feature-specific output before it is consumed. Calls sharing that target directory serialize. Normal Cargo documentation uses a different output directory.

Pass `--fresh` to `graindoc extract` to use an empty temporary compiler target. Configured Rust inputs accept `"fresh": true`. This retains a reproducible comparison path and permits extraction where the normal target directory is unwritable. Cargo's own declared-input rules still apply to build scripts and procedural macros; persistent compiler artifacts do not make undeclared inputs trackable.

The engine conformance checks compare fresh and reused JSON after source additions/removals, feature toggles, dependency macro changes, and deletion of rustdoc output. They also check dependency artifact modification times and concurrent extractions with different features.

## Measurement

Run `python3 benchmarks/engine.py --runs 7` after building the release CLI. The harness records first population separately, alternates fresh/warm runs after warmup, and checks byte-for-byte model parity on every run. It uses an isolated compiler target without clearing the user's cache. OS caches remain warm. Wall time includes Cargo metadata, rustdoc, conversion, linking, and serialization; it does not include site generation or browser work.

See [recorded small-fixture results](../benchmarks/results/engine-rust-reuse.json). These establish the benefit on one 238-symbol package, not throughput or memory behavior on a large codebase. No TypeScript speedup is claimed by this change.

On the local Apple Silicon machine, seven alternating measured rounds produced a 410 ms median with fresh compiler targets and a 205 ms median with reused artifacts (2.00×). Initial population took 615 ms. All outputs were byte-identical, including diagnostics. The full conformance suite passed 111/111 checks; 37 Rust tests, formatting, and strict workspace Clippy also passed.

## TypeScript extraction and linking

The larger-package profiling pass is now implemented: inherited-type queries are batched, semantic type rendering is reused within a declaration, and the CLI uses a bounded shared buffer when loading model files. See [measurements, memory tradeoffs, and validation](typescript-engine-performance.md).

The [linker memory follow-up](linker-memory.md) compacts reference and documentation collections during deserialization. On the same corpus, combined-link peak RSS fell from 322 MiB to 247 MiB, preserving the faster model-loading path.

The [JSON serialization follow-up](json-serialization.md) reduces the production write stage from 302 ms to 187 ms with the same 8 KiB output buffer and effectively unchanged peak RSS. It retains byte-identical pretty JSON for file and stdout output.

The [TypeScript traversal follow-up](typescript-traversal.md) measures native compiler round trips and symbol-prefetch usage, batches inherited signatures and parameter/return types, and avoids unused literal and property-signature queries. It includes repeated memory measurements and an isolated declaration-edit benchmark.

The [TypeScript allocation follow-up](typescript-allocation.md) separates Node and Go memory, reuses semantic scanners, and buffers the Node-to-Rust JSON handoff by item. This permits inherited type-string batching with lower end-to-end peak RSS on the large workloads, including the previously regressing edit fixture. Validation extends to twelve packages and a shared dependency edit.

The [TypeScript incremental extraction follow-up](typescript-incremental.md) adds caller-owned compiler sessions and content-verified reuse of unchanged results. Edited packages still rebuild a complete program. Results remain independent of rendering and linking.

## Remaining engine experiments

1. Extend the measured TypeScript corpus to larger monorepos and measure large Rust dependency trees. Keep fresh, warm, and edited-source cases separate.
2. Investigate remaining compiler transport and type-rendering work, then targeted snapshot updates and affected-symbol extraction within sessions.
3. Extend linker scaling measurements beyond the current three-package, roughly 17,000-symbol corpus; preserve ambiguity, version selection, and cross-language fidelity.
4. Extend verified result reuse to other extractors only with complete input evidence. Include toolchain/configuration/lockfile changes; treat extensions and undeclared build inputs conservatively. A cache hit must not conceal a stale model.

These are proposed experiments, not implemented performance claims. Each optimization must preserve fresh-output parity and benefit engine consumers independently of the site generator.
