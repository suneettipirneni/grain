import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [configPath] = process.argv.slice(2);
if (!configPath) throw new Error("Usage: node origin.mjs FIXTURE.json");
const config = JSON.parse(await readFile(configPath, "utf8"));
const { Miniflare } = await import(pathToFileURL(resolve(config.miniflare)));
const worker = new Miniflare({
  modules: true, script: await readFile(config.workerBundle, "utf8"),
  compatibilityDate: "2026-07-30", host: "127.0.0.1", port: config.port,
  r2Buckets: ["GRAIN_DOCS"],
});
const bucket = await worker.getR2Bucket("GRAIN_DOCS");

async function seed(directory, keyOf) {
  const files = (await readdir(directory, { recursive: true })).filter(path => path.endsWith(".json"));
  for (let index = 0; index < files.length; index += 40) {
    await Promise.all(files.slice(index, index + 40).map(async path =>
      bucket.put(keyOf(path), await readFile(join(directory, path)))));
  }
}

await Promise.all([
  seed(config.grainModelDirectory, path => "grain/" + path),
  seed(join(config.upstreamPackage, "docs/discord.js/split"), path =>
    "upstream/discord.js/" + path.replace(/^main\./, config.version + ".")),
]);
await bucket.put("upstream/discord.js/versions.api.json", JSON.stringify([{ version: config.version }]));
await bucket.put("upstream/discord.js/home-README.md", await readFile(join(config.upstreamPackage, "README.md")));
console.log("Ready");
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, async () => {
  await worker.dispose();
  process.exit(0);
});
