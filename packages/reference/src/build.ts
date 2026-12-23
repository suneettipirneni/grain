import { gunzipSync, gzipSync } from "node:zlib";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { buildPack } from "./extract";
import { type Pin, pinnedAsset } from "./paths";
import { pinRoute } from "./catalog";
import { openPack } from "./pack";

const bytes = readFileSync(createRequire(import.meta.url).resolve("@graindoc/reference/worker.wasm"));
export const compiler = createHash("sha256").update(bytes).digest("hex").slice(0, 20);

let wasm: WebAssembly.Module | undefined;
export async function buildPin(pkg: Pin) {
  const pack = await buildPack((wasm ??= new WebAssembly.Module(bytes)), pkg);
  return { pack, index: gzipSync(gunzipSync(openPack(pack).index), { level: 9 }) };
}

export function referencePins(pins: readonly Pin[], { emitIndex = true } = {}) {
  return {
    name: "grain-pins",
    apply: "build" as const,
    applyToEnvironment: (env: { name: string }) => env.name === "client",
    async buildStart(this: {
      emitFile(file: { type: "asset"; fileName: string; source: string | Uint8Array }): unknown;
    }) {
      this.emitFile({
        type: "asset",
        fileName: "_headers",
        source: pins
          .flatMap((pkg) =>
            (emitIndex ? [".pack", ".index"] : [".pack"]).map(
              (ext) =>
                pinnedAsset(pkg, compiler) +
                ext +
                "\n  Cache-Control: public, max-age=31536000, immutable\n",
            ),
          )
          .join(""),
      });
      for (const pkg of pins) {
        const { pack: source, index } = await buildPin(pkg);
        if (emitIndex)
          this.emitFile({
            type: "asset",
            fileName: pinnedAsset(pkg, compiler).slice(1) + ".index",
            source: index,
          });
        this.emitFile({ type: "asset", fileName: pinnedAsset(pkg, compiler).slice(1) + ".pack", source });
      }
    },
  };
}

/** Prerender only catalog overviews, leaving queries and latest to Start. */
export function referencePages(pins: readonly Pin[]) {
  return {
    prerender: {
      enabled: true,
      crawlLinks: false,
      autoStaticPathsDiscovery: false,
      concurrency: 1,
      failOnError: true,
    },
    pages: pins.map((pkg) => ({
      path: pinRoute(pkg),
      prerender: {
        enabled: true,
        outputPath: pinnedAsset(pkg, compiler) + ".html",
        onSuccess: ({ html }: { html: string }) => {
          if (!html.includes("data-render=") || !html.includes("overview-heading"))
            throw Error("Invalid pinned overview " + pinRoute(pkg));
        },
      },
    })),
  };
}
