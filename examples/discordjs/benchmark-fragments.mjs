import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join, sep } from "node:path";
import { setTimeout } from "node:timers/promises";
import { createDiscordDocsClient } from "./site-client.mjs";

const [directory, slug, version, ...pages] = process.argv.slice(2);
if (!directory || !slug || !version || !pages.length) {
  throw new Error("Usage: node examples/discordjs/benchmark-fragments.mjs FRAGMENTS SLUG VERSION client.class message.class guild.class");
}
const files = new Map(await Promise.all((await readdir(directory, { recursive: true }))
  .filter(path => path.endsWith(".json"))
  .map(async path => {
    const text = await readFile(join(directory, path), "utf8");
    return [path.split(sep).join("/"), { text, bytes: Buffer.byteLength(text) }];
  })));
const manifest = JSON.parse(files.get("manifest.json").text);
const stripped = JSON.stringify({ ...manifest, packages: manifest.packages.map(({ prefetch, routes, overview, ...entry }) => entry) });
const withoutHints = { text: stripped, bytes: Buffer.byteLength(stripped) };
const prefetched = JSON.stringify({ ...manifest, packages: manifest.packages.map(({ routes, overview, ...entry }) => entry) });
const withoutRoutes = { text: prefetched, bytes: Buffer.byteLength(prefetched) };
const modes = ["unhinted", "prefetch", "route"];
const trials = 36;

async function measure(page, mode, delay) {
  const jobs = [];
  const metrics = { elapsed: 0, parse: 0, bytes: 0, reads: 0 };
  const client = createDiscordDocsClient("https://grain.invalid/", {
    async fetch(url) {
      const path = url.pathname.slice(1);
      const artifact = path === "manifest.json"
        ? ({ unhinted: withoutHints, prefetch: withoutRoutes })[mode] ?? files.get(path)
        : files.get(path);
      metrics.reads++;
      metrics.bytes += artifact?.bytes ?? 0;
      const wait = delay && setTimeout(delay);
      if (wait) jobs.push(wait);
      await wait;
      return {
        status: artifact ? 200 : 404,
        ok: Boolean(artifact),
        json() {
          const start = performance.now();
          const value = JSON.parse(artifact.text);
          metrics.parse += performance.now() - start;
          return value;
        },
      };
    },
  });
  const start = performance.now();
  const data = await Promise.all([
    client.read(slug, `${version}.${page}.api.json`),
    client.read(slug, `${version}.sitemap.api.json`),
  ]);
  metrics.elapsed = performance.now() - start;
  assert.ok(data[0], page);
  await Promise.all(jobs);
  return { data, metrics };
}

function percentile(values, quantile) {
  return values.sort((a, b) => a - b)[Math.ceil(values.length * quantile) - 1];
}

for (const page of pages) {
  const baseline = await measure(page, modes[0], 0);
  for (const mode of modes.slice(1)) {
    const candidate = await measure(page, mode, 0);
    assert.deepEqual(candidate.data, baseline.data, `${page}: ${mode}`);
  }
  for (const delay of [0, 12]) {
    const results = new Map(modes.map(mode => [mode, []]));
    for (let sample = 0; sample < trials + 6; sample++) {
      for (const mode of sample % 2 ? [...modes].reverse() : modes) {
        const { metrics } = await measure(page, mode, delay);
        if (sample >= 6) results.get(mode).push(metrics);
      }
    }
    for (const [mode, samples] of results) {
      const p = (field, q = 0.5) => Number(percentile(samples.map(sample => sample[field]), q).toFixed(2));
      console.log(JSON.stringify({ page, mode, delay, trials, p50Ms: p("elapsed"), p95Ms: p("elapsed", 0.95),
        parseMs: p("parse"), reads: p("reads"), bytes: p("bytes") }));
    }
  }
}
