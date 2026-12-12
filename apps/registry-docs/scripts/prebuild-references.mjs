// Bundle expensive catalog releases with the server. Keep the manifest
// and metadata small and readable, and decompress each declaration on demand.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { bundledReleases } from "../lib/bundled.ts";
import { openRelease, releaseDetails } from "../lib/registry.ts";

const compress = promisify(gzip);
const root = resolve(".grain-runtime/references");
await mkdir(root, { recursive: true });

for (const { name, version, path, entryPoint } of bundledReleases) {
  const id = { ecosystem: "npm", name, version };
  const target = join(root, `${name}@${version}`);
  const scratch = await mkdtemp(join(root, ".build-"));
  process.env.GRAIN_CACHE_DIR = scratch;
  try {
    const [, details] = await Promise.all([openRelease(id), releaseDetails(id)]);
    const [key] = await readdir(scratch);
    const source = join(scratch, key);
    for (const group of ["packages", "chunks"]) {
      const directory = join(source, group);
      const files = await readdir(directory);
      for (let start = 0; start < files.length; start += 8) {
        await Promise.all(
          files.slice(start, start + 8).map(async (file) => {
            const input = join(directory, file);
            await writeFile(input + ".gz", await compress(await readFile(input)));
            await rm(input);
          }),
        );
      }
    }
    await writeFile(join(source, "details.json"), JSON.stringify(details));
    await rename(source, target);
  } finally {
    delete process.env.GRAIN_CACHE_DIR;
    await rm(scratch, { recursive: true, force: true });
  }

  // Exercise the deployment read path, including a real compressed chunk.
  const { view } = await openRelease(id);
  const symbol = view.lookup(path, { entryPoint })[0]?.symbol;
  assert.ok(symbol, `Missing ${name}@${version} export ${path.join(".")}`);
  assert.ok((await view.symbol(symbol.id))?.signature?.text, `Missing ${symbol.id} signature`);
}
