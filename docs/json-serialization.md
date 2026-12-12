# JSON serialization performance

The CLI's API-model JSON output now writes faster while retaining the same streaming buffer and byte-for-byte pretty JSON format. On the local 16,914-symbol workload, the production write stage fell from 302 ms to 187 ms. Peak RSS remained effectively flat: about 247 MiB, with a measured difference of 0.2 MiB.

## What changed

The output helper previously exposed a `dyn Write` outside its buffer. Every token and indentation fragment crossed that dynamic-dispatch boundary. It now exposes a concrete `BufWriter`, allowing Rust to optimize those frequent writes; the underlying file or stdout handle remains dynamically selected when the buffer flushes.

The default pretty formatter also emits one two-space write per indentation level. The new formatter emits indentation in blocks from a fixed 128-byte space constant. It retains serde_json's standard layout and delegates escaping, number formatting, and value serialization to serde_json. It supports deeper indentation by repeating the fixed block.

Both file and stdout buffers remain **8 KiB**. There is no output-sized temporary string, output vector, indentation cache, parallel serialization queue, or additional heap buffer. The formatter's state is a depth counter and a boolean. File output still flushes a temporary file before atomically replacing its destination.

For the same 119,867,696-byte output, logical formatter writes fell from **50,411,404 to 20,973,838**. These counts include the final newline. They are calls into a counting writer, not filesystem system calls; the buffer already combines many logical writes into each OS write. See the [write-count record](../benchmarks/results/serialization-writes.json).

## Measured results

Nine uninstrumented rounds per variant measure CLI wall time and peak RSS. Nine separate instrumented rounds measure the production `json.write` stage. Variant order rotates and reverses, each invocation starts a new process, and OS caches remain warm. Every invocation, including instrumented runs, must produce the same output hash as the saved baseline binary.

| Workload | JSON write before → after | Entire command before → after | Peak RSS before → after |
| --- | ---: | ---: | ---: |
| Combined models, file output | 302 → 187 ms | 613 → 493 ms | 247.16 → 247.36 MiB |
| Symbolic-resolution stress case | 302 → 184 ms | 708 → 592 ms | 243.22 → 243.45 MiB |
| One 114 MiB input, streaming reader | 308 → 187 ms | 805 → 683 ms | 197.00 → 197.27 MiB |
| Combined models, redirected stdout | 285 → 158 ms | 600 → 469 ms | 247.14 → 247.31 MiB |

The write stage improved by approximately 38–45%; complete commands improved by 15–22%. Peak RSS differences were below 0.3 MiB (under 0.2%) rather than mathematically zero. The existing memory reduction from compact model collections is preserved, and these changes add no output-size-dependent allocation.

`json.write` includes serialization, flushing the buffer, and file publication where applicable. Its samples are measured in the actual CLI output path. Parent stages overlap children; do not add profiler totals indiscriminately. File publication and stdout have different I/O behavior and should be compared within their respective rows.

These are local Apple Silicon measurements on the same Discord.js, Discord API Types, and TypeScript models used in the [linker memory follow-up](linker-memory.md). They are not cold-disk measurements or general throughput guarantees. Existing compiler diagnostics remain visible; the benchmark's normal message policy maps their severities to warnings so link commands can complete.

## Reproduction and verification

The [benchmark instructions](../benchmarks/README.md#json-serialization) cover repeated stage profiling, redirected stdout, and the standalone logical-write counter. [Raw results](../benchmarks/results/json-serialization.json) retain all samples, stage profiles, input hashes, output hashes, and binary hashes.

Targeted tests compare the formatter with serde_json's default pretty writer for empty and nested containers, numbers, enum representations, control characters, Unicode, and indentation deeper than one block. Tests also exercise short writes, propagated I/O failures, the trailing newline, and preservation of an existing destination when serialization fails. The conformance suite now checks that redirected stdout and atomic file output produce identical JSON.

Final validation passed [112/112 conformance checks](../benchmarks/results/serialization-conformance.json), 44 Rust tests, formatting, and strict workspace Clippy. Fresh extraction of all three larger TypeScript packages also matched their saved baseline models. The release binary's hash matches the measured candidate.
