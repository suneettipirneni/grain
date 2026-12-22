# Native SQLite and JavaScript AQL execution

Native SQL won indexed exact-name and sorted top-ten queries on both packages. Repeating a member query with decoded declarations already in memory was fastest with JS over packs. The two SQLite modes read the same files, including the same indexes and planner statistics.

| Mode | Storage | Execution |
| --- | --- | --- |
| Pack | Compressed pack | JS scans summaries and retains decoded blocks |
| SQLite + JS | SQLite snapshot | SQLite supplies candidates using one index. JS filters and sorts, then fetches each matching declaration separately |
| Native SQL | Same SQLite snapshot | AQL compiles to a prepared statement per query object and file. SQLite filters, orders, limits and projects, joining declarations only for details |

Package selection, export resolution, cross-file merging and output aliases stay in JS. Text columns containing supplementary characters use a UTF-16 sort key for JS-compatible order. New snapshots record those columns, collect planner statistics and index kind plus name. The compound index lets SQLite satisfy the sorted top-ten query without sorting all matches. The speedup reflects that access path as well as the reduction in JS work.

## One package

Medians over nine fresh processes per mode, rotating order. First read includes opening a local file and returning names and signatures for 28 public Client methods or 20 public APIUser properties from ./v10. Repeat timings use the same query object and connection. Name lookups request the ID and name of Client or APIUser. Sort requests the first ten method or property IDs ordered by name. The first sorted call includes statement preparation on an already open connection. The full scan reads IDs and signatures after the repeated lookups.

| Package | Mode | First read (ms) | Repeat (µs) | Names only (µs) | Exact name (µs) | First sort (µs) | Repeat sort (µs) | Full scan (ms) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| discord.js 14.28.1 | Pack | 23.61 | 15.3 | 10.7 | 62.6 | 961 | 281.6 | 90.5 |
| discord.js | SQLite + JS | 1.82 | 657.8 | 114.1 | 17.1 | 2668 | 1962.4 | 100.0 |
| discord.js | Native SQL | 1.75 | 539.8 | 51.3 | 12.5 | 129 | 23.2 | 56.6 |
| discord-api-types 0.38.62 | Pack | 26.65 | 11.4 | 8.0 | 85.9 | 972 | 588.3 | 60.4 |
| discord-api-types | SQLite + JS | 1.38 | 294.8 | 66.7 | 17.1 | 6435 | 4740.5 | 85.2 |
| discord-api-types | Native SQL | 1.28 | 148.0 | 42.8 | 12.9 | 125 | 22.5 | 44.7 |

Converting a pack took 253 ms and 199 ms respectively (median of three builds). File sizes were 1.43 and 1.10 MiB for packs, 17.46 and 14.45 MiB for SQLite. The benchmark verified the same projected fields for all 5,076 and 5,619 declarations and checked ordered query results.

## Nine attached versions

The catalog also includes discord.js 14.27.0 and the pinned builders, collection, formatters, rest, util and ws packages. Each mode runs in nine fresh processes. The targeted query reads names and signatures for all direct Client members in 14.28.1. The catalog search finds declarations named Client across all nine sources. Catalog, targeted and search results matched across modes.

| Mode | Storage (MiB) | Open and list (ms) | Targeted repeat (µs) | Catalog search (µs) | Active RSS change (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Pack | 4.48 | 47.79 | 25.0 | 263.4 | 70.3 |
| SQLite + JS | 57.19 | 2.22 | 943.1 | 128.3 | 23.0 |
| Native SQL | 57.19 | 1.88 | 728.2 | 91.5 | 21.2 |

## Reproduce

Node 24.22.3 on macOS arm64, local files, warm OS cache. Repeats are per-call batch averages, reported as medians across processes. RSS change includes native memory and varies with allocator behavior. Timings exclude process startup, imports, extraction, network, SSR and CDN delivery. The measurements cover one local SQLite file per release. They do not measure D1, concurrent traffic or a shared multi-package database.

Run in the built reference package. The catalog benchmark expects a directory containing the pinned packs, including discord.js 14.28.1.

```sh
node --expose-gc bench/sqlite.mjs discord.js/14.28.1.pack discord-api-types/0.38.62.pack
node --expose-gc bench/catalog.mjs path/to/pinned
```
