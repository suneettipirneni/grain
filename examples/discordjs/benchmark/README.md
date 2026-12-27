# Controlled cache benchmark

The scripts separate HTTP response timing, browser navigation, offered load, and cache correctness. Results are JSONL. See [the recorded full comparison](../FULL-BENCHMARK.md) for the measured configuration and samples.

## Prepare the fixture

1. Run the generation harness against the pinned Discord.js checkout. Use the generated model directory and upstream split files from that run.
2. Apply the Discord.js website integrations described in the [example README](../README.md), bundle the current Graindoc adapter, and apply `cache-control.patch` inside the isolated website. The patch adds a benchmark-only upstream JSON cache, a process cache-reset endpoint, and source-request labels. Build the website once for all four variants. Keep this instrumentation in the isolated benchmark copy.
3. Bundle `worker.mjs` with esbuild (`--bundle --platform=neutral --format=esm`). Run `node origin.mjs FIXTURE.json`. The fixture config contains `miniflare` (the installed module file), `workerBundle`, `grainModelDirectory`, `upstreamPackage`, `version`, and `port`. All filesystem paths should be absolute. The origin serves native Graindoc at `/grain`, upstream split files at `/upstream`, and request counters at `/metrics`.
4. Start four Next processes from the same build. Set `BENCHMARK_ARM` to `upstream-off`, `grain-off`, `upstream-on`, or `grain-on`. Set `GRAIN_CACHE_MS=0` for off and `30000` for on. Graindoc uses `GRAIN_SERVER_URL=http://127.0.0.1:3210/grain`; upstream uses `GRAIN_DOCS_BUCKET_URL=http://127.0.0.1:3210/upstream`. Leave the other engine URL and `GRAIN_PROJECTED_DOCS_URL` empty. Use the same source URL, local README origin and local-development data selection as the example's existing controlled renderer fixture.

The reset endpoint increments a process-wide epoch, so route-handler and RSC module instances both discard their next shared-data lookup. `verify.mjs` asserts against origin counters that it actually resets the caches used by rendering. It also asserts source reads on each uncached request and zero source reads on a repeated cached request.

## Run measurements

A measurement config contains the origin and all four website origins:

```json
{
  "version": "14.16.3",
  "pages": ["Client", "Message", "Guild"],
  "origin": "http://127.0.0.1:3210",
  "arms": [
    { "name": "upstream-off", "url": "http://127.0.0.1:3211" },
    { "name": "grain-off", "url": "http://127.0.0.1:3212" },
    { "name": "upstream-on", "url": "http://127.0.0.1:3213" },
    { "name": "grain-on", "url": "http://127.0.0.1:3214" }
  ]
}
```

Set `playwright` to an installed Playwright module path if it is not resolvable from the workspace. Chrome must be installed. Run phases sequentially without other benchmark or build work:

```sh
node examples/discordjs/benchmark/verify.mjs config.json verify.jsonl
node examples/discordjs/benchmark/http.mjs config.json http.jsonl
node examples/discordjs/benchmark/browser.mjs config.json browser.jsonl
node examples/discordjs/benchmark/load.mjs config.json load.jsonl
node examples/discordjs/benchmark/expiry.mjs config.json expiry.jsonl
```

`POST /metrics` clears origin counters and returns the prior values. `GET /metrics` reads them. Record these at phase boundaries to distinguish actual source reads from renderer work. Browser routing blocks non-loopback requests and disables browser HTTP caching for all variants. Its LCP observation uses a fixed window after load and is not a field-LCP estimate.

The HTTP phase separately measures empty application caches and repeated requests. The load phase schedules 20 and 40 requests/s independently of completion, includes scheduler delay in reported latency, and retains failed requests. The expiry phase waits 31 seconds and asserts fresh reads after the configured TTL. Keep HTML caching disabled and use explicit labels if changing any of these controls.
