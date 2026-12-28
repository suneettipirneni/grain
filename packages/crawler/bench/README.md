# AQL execution and bridge costs

The crawler runs AQL directly in JavaScript. These measurements compare that implementation with the retired Rust/Wasm executor and two experimental SQL transports. All variants used the same in-memory models, plans, connection code and projections.

To reproduce the comparison, use the [benchmark revision](https://github.com/suneettipirneni/grain/tree/9f7314da90ea9c5857b255e05b68b9569a3704b8/packages/crawler/bench) with Node 24 and Rust. From `packages/crawler` run

```sh
rustup target add wasm32-unknown-unknown
node bench/ffi.mjs /path/to/discord.js/14.28.1.json /path/to/discord-api-types/0.38.62.json
```

The script builds the Rust comparison modules and checks ordered IDs and projected rows for equality. It rotates the variants, discards four warmup rounds and reports medians of 11 batch averages. The first timing column covers row selection alone. The second covers a warm `db.all()`, including source resolution and projection. Neither includes file I/O, initial decompression, module startup, SSR or network latency.

## Warm db.all results

Microseconds per call, Node 24.22.3 on macOS arm64. The two member reads return names and signatures for 28 public Client methods and 20 public APIUser properties in ./v10. Name scans match Client or APIUser across the full package. Sorted queries return the first ten methods or properties ordered by name.

| Package and query | Direct JS | Rust/Wasm | SQL to Rust | Prepared SQL to Rust | JS with tokens |
| --- | ---: | ---: | ---: | ---: | ---: |
| discord.js members | 9.2 | 11.9 | 12.9 | 11.7 | 11.0 |
| discord.js name scan | 60.3 | 320.3 | 341.1 | 338.9 | 288.3 |
| discord.js sorted | 289.2 | 449.1 | 551.1 | 549.2 | — |
| discord-api-types members | 6.3 | 7.5 | 8.6 | 7.6 | 7.2 |
| discord-api-types name scan | 67.9 | 350.3 | 378.1 | 378.4 | 320.3 |
| discord-api-types sorted | 589.9 | 875.3 | 1105.1 | 1099.2 | — |

The SQL prototype generates parameterized selection statements such as `SELECT rowid FROM candidates WHERE name = ? LIMIT ?`. It copies UTF-8 into Wasm memory, parses the benchmark subset in Rust and executes the resulting predicates with the same Rust engine. The prepared variant encodes and parses once outside the timed loop. Both resolve input values through JS callbacks. This tests transporting a plan across the boundary. SQLite query execution and Rust-owned storage are separate experiments.

## What crosses the boundary

The original bridge assigns integer tokens to JS field values in a new map on every scan. It calls the host for each predicate's operator and expected token, each tested field, each comparison and each emitted row. Instrumentation runs separately from the timed batches.

| Query | discord.js callbacks | discord-api-types callbacks |
| --- | ---: | ---: |
| Members | 128 | 64 |
| Name scan | 5,079 | 5,622 |
| Sorted | 15,697 | 33,108 |

A two-integer Wasm-to-JS callback added about 6.9 ns per iteration over a local Wasm add in a dependent loop. This is a microbenchmark, not a fixed cost per application call. The JS token control runs the unordered loop in JS with the original host callbacks and token map. That control retained most of the name-scan cost. Query text alone still leaves row access and tokenization on the hot path.
