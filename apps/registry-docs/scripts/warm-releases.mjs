// Run periodically with the same artifact credentials as the website.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openRelease, releaseFor } from "../lib/registry.ts";
import { bundledReleases } from "../lib/bundled.ts";

if (
  !process.env.GRAIN_ARTIFACT_URL ||
  !process.env.GRAIN_ARTIFACT_TOKEN ||
  process.env.GRAIN_REGISTRY_OFFLINE === "1"
) {
  throw new Error("Warming requires a shared artifact store and online registry access");
}

process.env.GRAIN_REQUIRE_PUBLISH = "1";
// Use the same pinned pnpm executable as the hosted runtime.
process.env.PATH = join(process.cwd(), "node_modules/.bin") + ":" + process.env.PATH;
for (const { name } of bundledReleases) {
  const scratch = await mkdtemp(join(tmpdir(), "grain-warm-"));
  process.env.GRAIN_CACHE_DIR = scratch;
  try {
    const id = await releaseFor({ name, ecosystem: "npm", version: "latest" });
    const { view } = await openRelease(id);
    console.log(`${id.name}@${id.version} has ${view.entryPoints().length} entry points`);
  } catch (error) {
    console.error(name, error.message);
    process.exitCode = 1;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
