import { build } from "vite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../", import.meta.url));
const [sourceArg, roundsArg] = process.argv.slice(2);
export async function run(source, rounds = "3", measure) {
  const outDir = await mkdtemp(join(root, ".ssr-"));
  const temp = await mkdtemp(join(tmpdir(), "grain-docs-"));
  try {
    if (!source)
      throw Error(
        "Provide a generated discord-api-types@0.38.62 registry-cache directory or set GRAIN_BIN and pass --generate",
      );
    const generate = source === "--generate";
    const cli = generate ? resolve(process.env.GRAIN_BIN ?? "target/release/grain") : undefined;
    await build({
      root,
      configFile: false,
      logLevel: "error",
      ssr: { noExternal: ["@grain/ui"] },
      build: { outDir, ssr: join(root, "bench/render.mjs") },
    });
    let hash;
    for (let i = 0; i < Number(rounds); i++) {
      const modes = generate ? ["stream", "preload", "declaration"] : ["buffered", "stream", "declaration"];
      for (const mode of modes.slice(i % 3).concat(modes.slice(0, i % 3))) {
        const dir = generate ? join(temp, mode + i) : resolve(source);
        const args = [join(outDir, "render.js"), dir, mode, ...(cli ? [cli] : [])];
        const env = { ...process.env, NODE_ENV: "production" };
        const row = measure
          ? await measure(args, env)
          : JSON.parse(execFileSync(process.execPath, args, { encoding: "utf8", env }));
        hash ??= row.hash;
        assert.equal(row.hash, hash);
        console.log(JSON.stringify(row));
      }
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
    await rm(temp, { recursive: true, force: true });
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await run(sourceArg, roundsArg);
