# Retained M3 generator experiment

The generator work is retained locally, but active development has shifted to the [extraction engine](engine-performance.md). The generator is an optional consumer. This report describes the experiment before the Rust compiler-reuse optimization; its source-site timings are historical.

Implemented work includes persistent extraction/page caches, bounded rendering, dependency records, invalidation explanations, unchanged-output reuse, and journaled publication recovery. See [usage and limits](generator-incremental.md).

## Measurements

[Recorded generator results](../benchmarks/results/generator-m3-timing.json) separate uncached computation, empty Graindoc caches, warm caches, and prose edits. They retain OS/compiler caches and are synthetic local measurements.

| Workload | Uncached median | Warm median | Prose edit median |
| --- | ---: | ---: | ---: |
| 1,000 Markdown pages | 289 ms | 242 ms | 285 ms |
| 10,000 Markdown pages | 2,851 ms | 2,724 ms | 2,791 ms |
| 111 pages with imported APIs | 136 ms | 44 ms | 66 ms |
| 111 pages with live extraction | 868 ms | 140 ms | 156 ms |

Large Markdown sites gained little: global discovery, validation, indexing, search serialization, and output verification remain. Empty Graindoc caches cost about 499 ms at 1,000 pages and 4,886 ms at 10,000 pages. Peak process RSS reached about 491 MiB. These results do not meet the original broad speed ambitions.

A separate Node search experiment measured full indexing at approximately 50 ms/570 ms for 1,000/10,000 records versus 0.2 ms/2 ms for replacing one record in an existing in-memory index. This is a candidate optimization, not measured browser or network performance of an implemented delta protocol.

Five local browser edits took approximately 796–1,337 ms to become visible, with another 73–114 ms until search was ready. Each edit skipped extraction and rendered one page; polling and whole-site work still dominated. The proposed 200 ms feedback target was not achieved.

## Verification

Before the engine follow-up, 37 Rust tests, 109 conformance checks, and 20 existing browser checks passed. Five additional browser edit cycles checked current content and search with extraction/page counters. Fresh and incremental output matched byte-for-byte in the benchmark corpus. Raw local browser and test logs are under `.grain/m3-evidence/`; these generated files are not part of the portable documentation contract.

The later engine conformance additions are reported separately. No further site milestones are implied by retaining this experiment.
