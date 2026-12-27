import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { extractPackage } from "./extract";
import { type Pin, pinnedAsset } from "./paths";
import { pinRoute } from "./catalog";

const bytes = readFileSync(createRequire(import.meta.url).resolve("../../../worker.wasm"));
export const compiler = createHash("sha256").update(bytes).digest("hex").slice(0, 20);

let wasm: WebAssembly.Module | undefined;
export async function buildPin(pkg: Pin) {
  return extractPackage((wasm ??= new WebAssembly.Module(bytes)), pkg);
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
