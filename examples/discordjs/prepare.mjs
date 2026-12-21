import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createGrainHandler } from "../../packages/server/src/index.mjs";
import { createDirectorySource } from "../../packages/server/src/node.mjs";
import { createDiscordDocsClient } from "./site-client.mjs";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { "source-base": { type: "string" } },
});
const [input, output] = positionals;
if (!input || !output || positionals.length !== 2) {
  throw new Error("Usage: node examples/discordjs/prepare.mjs [--source-base URL] FRAGMENTS_DIRECTORY_OR_URL NEW_OUTPUT_DIRECTORY");
}

const source = /^https?:\/\//i.test(input) ? input : createGrainHandler({ source: createDirectorySource(input) });
const site = createDiscordDocsClient(source, { sourceBase: values["source-base"] });
const destination = resolve(output);
await mkdir(dirname(destination), { recursive: true });
const stage = await mkdtemp(join(dirname(destination), `.${basename(destination)}-`));
try {
  const packages = new Set();
  const files = new Set();
  for await (const { slug, file } of site.files()) {
    const key = `${slug}/${file}`;
    if (files.has(key)) throw new Error(`Conflicting Discord.js documentation file ${key}`);
    files.add(key);
    if (!packages.has(slug)) {
      await mkdir(join(stage, slug));
      packages.add(slug);
    }
    const page = await site.read(slug, file);
    if (page === undefined) throw new Error(`Missing Discord.js documentation file ${key}`);
    await writeFile(join(stage, slug, file), JSON.stringify(page));
  }
  if (!files.size) throw new Error("No Discord.js-compatible packages in the Graindoc snapshot");
  await rename(stage, destination);
} finally {
  await rm(stage, { recursive: true, force: true });
}
