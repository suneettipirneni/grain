# Native fragment request efficiency

Graindoc now publishes compact declaration-page indexes and a compact root-navigation overview. The Discord.js server adapter opens the overview for its sidebar and sitemap and the page index for the requested declaration. Existing declaration chunks remain shared, and their reads overlap with index loading. Complete package navigation, diagnostics and arbitrary reference resolution still use the canonical index.

## Same-build SSR measurement

Measured with Discord.js 14.16.3, one Next.js 16.4.6 production build, and one local workerd/R2 origin. The renderer, source input and declaration bodies were identical. The previous Graindoc variant retained prefetch hints but ignored the new page indexes and overview. The updated variant used both. SSR fetches used `no-store`, and `GRAIN_CACHE_MS=0` disabled the shared snapshot cache. These are same-machine measurements, not a production deployment or browser LCP measurement.

Median HTTP TTFB uses 21 measured requests per page and variant after five discarded warmup rounds, rotating variant order. [Raw SSR samples](benchmarks/native-views-ssr.jsonl)

| Page | Upstream | Graindoc with prefetch | Graindoc with page and overview indexes | Graindoc reduction |
| --- | ---: | ---: | ---: | ---: |
| Client | 44.3 ms | 72.1 ms | 43.5 ms | 40% |
| Message | 37.8 ms | 59.0 ms | 29.5 ms | 50% |
| Guild | 50.7 ms | 67.4 ms | 34.8 ms | 48% |

The updated path is effectively tied with upstream on Client and faster on Message and Guild in this run. The two Graindoc variants rendered identical link and anchor multisets on all three pages. Compressed HTML sizes can differ because Suspense completion changes streaming boundaries.

An open-loop run scheduled 20 requests per second per variant, rotating pages and variant order over three 60-request windows per variant. Times start at the intended request schedule, so queueing is included. Scheduler delay was at most 1.4 ms at p95. This tests one offered load, not maximum capacity. [Raw load samples](benchmarks/native-views-load.jsonl)

| Variant | Median TTFB | p95 TTFB | p95 complete response |
| --- | ---: | ---: | ---: |
| Upstream | 43.9 ms | 105.8 ms | 155.5 ms |
| Graindoc with prefetch | 223.3 ms | 312.0 ms | 349.7 ms |
| Graindoc with page and overview indexes | 36.9 ms | 61.5 ms | 71.7 ms |

## How the bottleneck was isolated

The earlier prefetch optimization overlapped chunk reads with the package index, improving transport latency while leaving index parsing and navigation construction on the request path. Removing diagnostics in an experiment saved only part of the cost. A request-traced index slice then showed that most of the package's summaries were unnecessary for an individual declaration.

The implemented page indexes compute this selection at generation time. They retain declaration descendants, inherited members, events, reference summaries, ancestors, and canonical export aliases. Their chunk tables contain only retained chunk addresses, so unrelated dedicated-chunk edits do not change a page index's content address.

A page-only SSR ablation found virtually no end-to-end gain. The sidebar opened the canonical index first. Adding the overview removed that dependency. The overview preserves root exports and entry-point order, conditions and visibility at every release tier, including entry points whose first exports are nested or hidden. Both optimizations are needed for this site's request shape.

Full-site testing also caught redundant navigation-map construction for fallback pages. The adapter now shares one canonical map per package. Scope-specific maps are created only for actual scoped views.

## Read and storage costs

For this pinned input, the canonical compact index is 1,835,867 bytes. The overview is 291,551 bytes. Client, Message, Guild, User and Shard page indexes are respectively 24,772, 15,200, 21,406, 7,746 and 5,326 bytes. The manifest grows from 8,627 to 15,024 bytes. All 96 page-index files total 1,111,877 bytes before compression; the overview adds another 291,551 bytes. No declaration bodies are duplicated.

The generator bounds page indexes to the 96 hinted families and omits any view that is not at least 50% smaller than the canonical index. The client falls back for other routes and older datasets. This bounds extra storage but means the optimization does not cover every page. Full package traversal still pays for the canonical index.

A separate replay requests each declaration and its sitemap concurrently through one fresh client. It verifies exact data equality and alternates variants over 36 measured trials after six warmups. With zero simulated transport delay, median preparation drops from 11.4–14.8 ms to 4.6–8.4 ms. Total raw artifact bytes per request fall by 65–77%, including the overview and manifest. The updated path makes one additional artifact request, overlapping it with the existing reads. These replay numbers exclude React rendering and are not HTTP latency claims. [Replay samples](benchmarks/native-views-data.jsonl)

```sh
node examples/discordjs/benchmark-fragments.mjs ./fragments discord.js 14.16.3 \
  client.class message.class guild.class user.class shard.class
```

The replay reports p50, p95, parsing time, read count and bytes for unhinted, prefetched, and page-plus-overview variants at 0 ms and 12 ms simulated artifact delay. Request isolation, output parity, ablation, and scheduled-load timing separate format cost, transport overlap, and queueing effects. [Brendan Gregg's performance methodology](https://www.brendangregg.com/methodology.html) and [wrk2 on coordinated omission](https://github.com/giltene/wrk2#the-tech-gory-details) describe these measurement approaches.

## Validation and downstream use

All 1,965 Discord.js 14.18.0 declaration pages match canonical projection exactly, including 106 pages opened through the new scoped indexes. Publishing validation accepted 461 generated page indexes across the 12-package fixture. The 95-feature conformance suite covers page dependency selection, unchanged-page reuse after unrelated edits, overview release/condition parity, and SSR hydration. Client/server tests cover fallback, snapshot isolation, deduplicated reads, publication updates and rejection of inconsistent indexes.

Use `client.openRoute(id, publicPath)` for a declaration, `client.openOverview(id)` for root navigation, and `client.openPackage(id)` for complete traversal. React exposes `useApiRoute` and `useApiOverview`. Hosting uses the existing artifact endpoints on Next, Hono, Workers and Axum. See [page-index semantics](../../docs/fragments.md#page-indexes).
