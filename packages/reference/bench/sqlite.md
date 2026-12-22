# AQL storage comparison

Node 24.22.3 on macOS arm64. All measurements use prebuilt files on a local filesystem with a warm OS cache. They exclude extraction, process startup, module imports, network, HTML rendering and CDN delivery. These historical measurements used the package-first queries and Rust/Wasm executor at commit 2d4ff2a. The current JS executor changes scan costs.

Run these commands in the built reference package. The catalog workload expects a directory containing the pinned packs, including discord.js 14.28.1.

```sh
node --expose-gc bench/sqlite.mjs discord.js/14.28.1.pack discord-api-types/0.38.62.pack
node --expose-gc bench/catalog.mjs path/to/pinned
```

## One package

Medians over nine fresh processes per backend, alternating their order. First read includes opening the file and returning names and signatures for 28 public Client methods or 20 public APIUser properties from ./v10. Repeats are per-call averages in a warm connection, with the median taken across processes. RSS is the change in resident memory after the first read and GC. It includes more than the JS heap and varies with allocation patterns. The scan reads every signature after the timed lookups.

| Package | Storage | Size (MiB) | First (ms) | Repeat (µs) | Exact name (µs) | Scan (ms) | RSS change (MiB) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| discord.js 14.28.1 | Pack | 1.43 | 26.49 | 18.65 | 316.34 | 89.31 | 33.55 |
| discord.js 14.28.1 | SQLite | 17.31 | 4.07 | 658.88 | 17.90 | 101.63 | 7.36 |
| discord-api-types 0.38.62 | Pack | 1.10 | 29.14 | 15.05 | 356.39 | 58.23 | 36.28 |
| discord-api-types 0.38.62 | SQLite | 14.26 | 3.55 | 304.38 | 17.98 | 87.61 | 7.25 |

Conversion from a pack took 283 ms and 197 ms respectively (three runs each). All projected symbol fields matched for 5,076 and 5,619 declarations. SQLite uses a name index where packs scan summaries. Packs retain decoded blocks while SQLite decodes matching JSON on each request. These results compare the implemented access paths, including their indexing and caching choices.

## Nine attached package versions

The catalog includes the two packages above, discord.js 14.27.0 and the pinned builders, collection, formatters, rest, util and ws packages. Medians over seven fresh processes per backend. The targeted query reads names and signatures for all direct Client members in 14.28.1. The catalog search finds declarations named Client across all nine sources. The benchmark verifies identical catalog, member and search results.

| Storage | Total (MiB) | Open and list (ms) | Targeted repeat (ms) | Catalog search (ms) | Active RSS change (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Pack | 4.48 | 51.41 | 0.027 | 1.164 | 75.44 |
| SQLite | 56.61 | 4.00 | 0.929 | 0.136 | 24.95 |

SQLite is useful for a local, read-heavy catalog when memory and startup dominate. Packs remain compact for transfer and efficient for hot member pages. This experiment uses one local SQLite file per release. It does not measure concurrent traffic, remote SQL, or a shared multi-package database.
