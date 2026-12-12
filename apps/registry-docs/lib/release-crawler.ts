import { createFragmentCrawler, type FragmentCrawler } from "@graindocs/crawler";
import { createNativeFragmentCrawler } from "@graindocs/crawler/native";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";

const decompress = promisify(gunzip);

// Keep one immutable snapshot for nearby navigations and previews. The
// budget counts encoded bytes, including chunks fetched lazily by the view.
export function releaseCrawlerCache(maxBytes = 16 * 1024 * 1024) {
  let last: {
    directory: string;
    manifest: string;
    crawler: FragmentCrawler;
    expiry: NodeJS.Timeout;
  } | undefined;

  function clear() {
    clearTimeout(last?.expiry);
    last = undefined;
  }

  return async (directory: string, compressed = false) => {
    let manifest: string;
    try {
      manifest = await readFile(join(directory, "manifest.json"), "utf8");
    } catch (error) {
      if (last?.directory === directory) clear();
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    if (last?.directory === directory && last.manifest === manifest) {
      last.expiry.refresh();
      return last.crawler;
    }

    // All index and declaration paths in the manifest are content-addressed.
    // The dependency graph has a fixed name and is read separately on every request.
    let remaining = maxBytes - Buffer.byteLength(manifest);
    const read = async (file: string): Promise<Buffer> => {
      const path = join(directory, file);
      const bytes = compressed ? await decompress(await readFile(path + ".gz")) : await readFile(path);
      remaining -= bytes.length;
      if (remaining < 0 && last?.crawler === crawler) clear();
      return bytes;
    };
    const addon = process.env.GRAIN_CRAWLER_NATIVE;
    const crawler: FragmentCrawler = addon
      ? createNativeFragmentCrawler(manifest, read, addon)
      : createFragmentCrawler(manifest, async file => JSON.parse((await read(file)).toString("utf8")));
    clear();
    if (remaining >= 0) {
      last = { directory, manifest, crawler, expiry: setTimeout(clear, 60_000).unref() };
    }
    return crawler;
  };
}
