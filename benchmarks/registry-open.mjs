// Run with --expose-gc to sample retained heap once the first symbol is ready.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createFragmentCrawler } from "../packages/crawler/src/index.mjs";
import { createNativeFragmentCrawler } from "../packages/crawler/src/native.mjs";

const [before, after, round] = process.argv.slice(2);
if (!after || !global.gc) throw new Error("Usage: node --expose-gc benchmarks/registry-open.mjs BEFORE_DIR AFTER_DIR");

async function sample(label, directory, round) {
  const load = async file => JSON.parse(await readFile(join(directory, file), "utf8"));
  global.gc();
  const initial = process.memoryUsage();
  const start = performance.now();
  const manifest = await load("manifest.json");
  const addon = label === "after" && process.env.BENCH_NATIVE;
  const crawler = addon
    ? createNativeFragmentCrawler(manifest, file => readFile(join(directory, file)), addon)
    : createFragmentCrawler(manifest, load);
  const view = await crawler.openPackage(manifest.packages[0].id);
  const opened = performance.now();
  const entryPoint = view.entryPoints().find(p => p.path === "./v10");
  assert(entryPoint);
  const name = "RESTPutAPIApplicationCommandsResult";
  const found = view.lookup([name], { entryPoint })[0].symbol;
  const routed = performance.now();
  const declaration = await view.symbol(found.id);
  const ready = performance.now();
  assert(declaration.signature.text.includes(name));
  let sidebarMs, roots;
  if (process.env.BENCH_NATIVE) {
    const sidebar = performance.now();
    roots = view.children([], { entryPoint }).length;
    sidebarMs = performance.now() - sidebar;
    assert(roots > 0);
  }
  global.gc();
  const retained = process.memoryUsage();
  const heap = (retained.heapUsed - initial.heapUsed) / 1048576;
  const rss = (retained.rss - initial.rss) / 1048576;
  const peak = process.resourceUsage().maxRSS / 1024;
  const warm = performance.now();
  for (let i = 0; i < 100; i++) await view.symbol(view.lookup([name], { entryPoint })[0].symbol.id);
  const repeated = (performance.now() - warm) / 100;
  console.log(JSON.stringify({ round, label, index: opened - start, nav: routed - opened, chunk: ready - routed,
    total: ready - start, heap, rss, peak, sidebarMs, roots, repeated }));
}

if (round !== undefined) {
  await sample(before, after, Number(round));
} else {
  // Each process starts with no reachable crawler or pending reads from the
  // previous sample. Node startup is outside the timed section.
  for (let i = 0; i <= 10; i++) {
    const cases = [["before", before], ["after", after]];
    for (const [label, directory] of i % 2 ? cases.reverse() : cases) {
      execFileSync(process.execPath, ["--expose-gc", process.argv[1], label, directory, String(i)], { stdio: "inherit" });
    }
  }
}
