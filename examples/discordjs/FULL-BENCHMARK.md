# Full cache-on/cache-off comparison

Measured December 6, 2026 on an Apple M1 with 8 logical CPUs and 16 GiB RAM, Node 24.22.3, Next.js 16.4.6, and Chrome 158.0.8127.108. Both engines used freshly generated Discord.js 14.16.3 outputs from revision `1b0ed9914f2832c2c31e539136330d59320d316d`, one production renderer build, and one local workerd/R2 origin.

Graindoc is substantially faster with shared data caches enabled in this workload. With them disabled, individual-page results are mixed. Its cached variant also withstands the higher offered request rate with much lower queueing latency.

## Cache controls

Four processes ran the same renderer: upstream/off, Graindoc/off, upstream/on and Graindoc/on. Every HTML request performed SSR. Next fetches used `no-store`; no HTML/CDN cache or Cloudflare fragment cache participated.

For the enabled comparison, Graindoc used its existing 30-second client snapshot and projected-page cache. Upstream received a benchmark-only, equally timed cache of parsed split documents. Each epoch clears its shared data at expiry, and both page/document caches are bounded at 128 entries. The three-page workload fits within those bounds. Request-local reuse remains available in all variants.

Origin counters verified that repeated Client requests made two source reads for uncached upstream and six for uncached Graindoc, and zero reads for either cached variant. Explicit resets forced fresh reads from both engines. A separate 31-second expiry check verified that both resumed source reads after their TTL. Empty-cache timings reset application data while keeping the server process and renderer warm; they do not measure process startup.

The generation benchmark ran separately from all serving measurements. Serving phases ran sequentially, with rotating engine and page order. Browser testing closed before the offered-load tests began. [Cache verification](benchmarks/full-cache-comparison/cache-verification.jsonl), [expiry samples](benchmarks/full-cache-comparison/expiry.jsonl), [machine-readable summary](benchmarks/full-cache-comparison/summary.json)

## Generation

Five measured runs after one warmup, alternating generator order. Every run wrote fresh output. Dependency installation and the shared build of dependency declarations were outside the timer. Graindoc includes extraction, JSDoc enrichment, linking and the current fragment/page-index/overview generation. Upstream includes JSDoc, its API Extractor fork and split-document generation.

| Engine | Median generation |
| --- | ---: |
| Upstream | 8.840 s |
| Graindoc | **3.581 s** |

Graindoc took **59.5% less wall time**, or about 2.47× the generation throughput. This rerun uses newly generated outputs from both current pipelines, rather than the saved model used in the earlier index-only experiments. [Raw generation runs](benchmarks/full-cache-comparison/generation.json)

## SSR responses

Median TTFB in milliseconds. Repeated-request measurements contain 25 samples per page/variant after six discarded rounds and explicit warmup. The enabled variants use the 30-second cache policy. [Raw HTTP samples](benchmarks/full-cache-comparison/http.jsonl)

| Page | Upstream off | Graindoc off | Upstream on | Graindoc on |
| --- | ---: | ---: | ---: | ---: |
| Client | 41.2 | 43.7 | 32.1 | **23.0** |
| Message | 41.5 | **24.7** | 32.3 | **14.7** |
| Guild | 45.2 | 46.6 | 45.9 | **21.8** |

With caches on, Graindoc reduces median TTFB by 28%, 54% and 53% respectively. With caches off, Message improves by 40%, while Client and Guild are slightly slower in this sample. These short local runs do not establish a decisive difference for the close Client/Guild pairs.

Nine separate empty-data-cache samples per page/variant give the following medians. Cache-enabled variants are reset immediately before every measured request.

| Page | Upstream off | Graindoc off | Upstream on, empty | Graindoc on, empty |
| --- | ---: | ---: | ---: | ---: |
| Client | 42.5 | 46.1 | 41.9 | 46.4 |
| Message | 40.4 | 26.1 | 43.0 | 26.8 |
| Guild | 52.2 | 48.5 | 50.3 | 48.7 |

## Chrome navigation

Median navigation-to-load-event time, in milliseconds, from nine measured full navigations per page/variant after four warmup rounds. Each variant used a separate browser context at 1440×900. Third-party requests were blocked through Playwright routing, which also disables the browser HTTP cache, so asset-network work is included consistently across all four variants. [Playwright routing behavior](https://playwright.dev/docs/api/class-browsercontext#browser-context-route)

| Page | Upstream off | Graindoc off | Upstream on | Graindoc on |
| --- | ---: | ---: | ---: | ---: |
| Client | 215.1 | **205.8** | 197.9 | **182.2** |
| Message | 228.1 | **199.7** | 183.7 | **159.1** |
| Guild | **216.4** | 226.2 | 197.4 | **168.1** |

With shared data caches enabled, Graindoc reaches load 8–15% sooner. Without them, Client and Message improve by 4% and 12%, while Guild is 5% slower. Normal TTL expiry remains active throughout browser testing, including its warmup. Browser load and HTTP TTFB are different metrics and were measured in separate phases.

Raw browser samples also contain DOMContentLoaded, document transfer bytes and an LCP observation taken 200 ms after load. That fixed observation window is diagnostic; it is not final field LCP. [Raw browser samples](benchmarks/full-cache-comparison/browser.jsonl)

## Offered load and queueing

Each offered rate used three 60-request windows per variant, rotating Client, Message and Guild. Each window began with an application-cache reset and page warmup. All windows fit within the 30-second TTL. Requests were scheduled independently of completion. Latency starts at the scheduled time, so queueing is included and slow responses do not reduce the offered rate. The scheduler's p95 delay was at most 1.9 ms.

| Offered requests/s | Variant | Median TTFB | p95 TTFB | p95 complete response |
| ---: | --- | ---: | ---: | ---: |
| 20 | Upstream off | 44.6 ms | 76.1 ms | 125.9 ms |
| 20 | Graindoc off | 42.7 ms | 66.4 ms | 73.3 ms |
| 20 | Upstream on | 38.8 ms | 68.7 ms | 90.8 ms |
| 20 | Graindoc on | **26.7 ms** | **35.6 ms** | **40.2 ms** |
| 40 | Upstream off | 851.4 ms | 1,251.1 ms | 1,548.3 ms |
| 40 | Graindoc off | 699.1 ms | 1,013.1 ms | 1,227.6 ms |
| 40 | Upstream on | 485.2 ms | 966.7 ms | 1,320.3 ms |
| 40 | Graindoc on | **24.7 ms** | **60.0 ms** | **147.1 ms** |

All **1,440 load-test requests returned HTTP 200**. At 40/s, both uncached variants and cached upstream accumulated substantial queues, while cached Graindoc sustained the offered work with much smaller tails in these windows. Two offered rates do not establish maximum capacity or production scalability. [Raw load samples](benchmarks/full-cache-comparison/load.jsonl)

## Fidelity and remaining costs

Cache mode preserved the exact link and anchor multisets within each engine on all three pages. Graindoc retained every upstream anchor, with the previously observed additional `cacheSweep` and `invalidated` anchors on Client. Every measured browser navigation also verified HTTP 200 and the expected page heading. [Parity checks](benchmarks/full-cache-comparison/parity.json)

Gzip HTML responses were approximately 52.8/34–35/46.7 KB for Graindoc versus 57.6/41.1/57.3 KB for upstream on Client/Message/Guild. Small differences between cache variants reflect streaming boundaries. [Compressed sizes](benchmarks/full-cache-comparison/compressed-bytes.txt)

Graindoc still reads more source artifacts and bytes on uncached SSR. Across the HTTP phase, uncached upstream averaged about 136 KB of raw source data per render, versus 691 KB for Graindoc. These are origin response-body bytes, excluding headers and HTML, with no source compression in the fixture. Graindoc's overlapping reads and smaller page/overview indexes reduce CPU and latency, but do not erase that bandwidth difference. Source-read counts drop to zero for a warm cache hit on both engines. [Origin counters](benchmarks/full-cache-comparison/http-origin.json)

These measurements used local loopback transport and fresh outputs. They are separate from earlier snapshot-based experiments and production deployment measurements. A networked cold request can be more sensitive to Graindoc's larger source payload.

## Reproduction

Use [the generation harness](benchmark-generation.mjs) with the pinned checkout and optimized Graindoc CLI. Use its final generated fragment directory and the final upstream split directory for the same workerd/R2 instance. The four website processes must share one build and use `GRAIN_CACHE_MS=0` or `30000`.

The [benchmark harness](benchmark/README.md) contains independent cache-verification, HTTP, Chrome, offered-load and expiry scripts. Its benchmark-only cache-control patch records the shared-cache comparison and reset instrumentation. [Input provenance](benchmarks/full-cache-comparison/provenance.json)
