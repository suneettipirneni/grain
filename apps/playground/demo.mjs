// Explicit opt-in build input. The regular build never fetches packages.
import { extract } from "@graindoc/npm";
import { writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
const djs = await extract("npm:discord.js@14.28.1");
const types = await extract("npm:discord-api-types@0.38.63", "./v10");
await writeFile(
  "demo.gz",
  gzipSync(JSON.stringify({ format_version: 1, packages: [...djs.packages, ...types.packages] })),
);
