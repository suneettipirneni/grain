import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { releaseCrawlerCache, saveRelease } from "../apps/registry-docs/lib/release-crawler.ts";

const id = { ecosystem: "npm", name: "discord-api-types", version: "0.38.62" };
const options = { entryPoint: { path: "./v10" } };
const name = "RESTPutAPIApplicationCommandsResult";
const compiler = await realpath("apps/registry-docs/node_modules/grain-typescript");
const rounds = Number(process.argv[2] ?? 3);
assert(Number.isSafeInteger(rounds) && rounds > 0);
let expected;

async function sample(dir, mode, round) {
  const args = [
    "registry", "npm", id.name + "@" + id.version,
    "--registry", "https://registry.npmjs.org/", "--typescript", compiler,
    "--format", "json", "--output", join(dir, "model.json"), "--graph", join(dir, "dependencies.json"),
    "--minimum", "public", "--include-referenced", "--public-tarball",
  ];
  if (mode === "scoped") args.push("--subpath", options.entryPoint.path);
  const start = performance.now();
  const run = spawnSync(process.env.GRAIN_BIN ?? "target/release/grain", args, {
    env: { ...process.env, GRAIN_PROFILE: "1", HOME: dir, TMPDIR: dir, npm_config_cache: join(dir, "npm") },
    encoding: "utf8", stdio: ["ignore", "ignore", "pipe"], maxBuffer: 4 << 20,
  });

  if (run.error) throw run.error;
  assert.equal(run.status, 0, run.stderr);
  const stages = new Map();
  for (const line of run.stderr.split("\n")) {
    if (!line.startsWith("GRAIN_PROFILE ")) continue;
    const stage = JSON.parse(line.slice("GRAIN_PROFILE ".length));
    stages.set(stage.stage, stage);
  }
  await saveRelease(dir);
  const { view } = await releaseCrawlerCache(0)(dir, id);
  const total = performance.now() - start;
  const entry = view.lookup([name], options)[0];
  assert((await view.symbol(entry.symbol.id)).signature.text.includes(name));
  const routes = Array.from(view.walk(options), ({ export: item, symbol }) =>
    [item.path, symbol?.kind, symbol?.name, symbol?.overload]);
  const coverage = {
    exports: routes.length,
    route_sha256: createHash("sha256").update(JSON.stringify(routes)).digest("hex"),
    points: (view.meta.extensions?.registry?.entry_points ?? view.entryPoints()).length,
  };
  expected ??= coverage;
  assert.deepEqual(coverage, expected);
  console.log(JSON.stringify({
    round, mode, total_ms: +total.toFixed(1),
    compile_ms: +stages.get("ts.compile_total").ms.toFixed(1),
    requests: stages.get("ts.native.traversal").requestCount,
    node_mib: +(stages.get("ts.node_memory").peak_rss_bytes / 1048576).toFixed(1),
    ...coverage,
  }));
}

for (let round = 1; round <= rounds; round++) {
  for (const mode of round % 2 ? ["full", "scoped"] : ["scoped", "full"]) {
    const dir = await mkdtemp(join(tmpdir(), "grain-scope-"));
    try {
      await sample(dir, mode, round);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
