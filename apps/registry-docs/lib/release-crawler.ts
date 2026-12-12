import { createFragmentCrawler, type FragmentCrawler } from "@graindocs/crawler";
import { createNativeFragmentCrawler } from "@graindocs/crawler/native";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";

const decompress = promisify(gunzip);
const hostedAddon = resolve(/*turbopackIgnore: true*/ ".grain-runtime/bin/grain-crawler.node");
const native = process.env.VERCEL === "1" && existsSync(hostedAddon) ? hostedAddon : undefined;

type Snapshot = {
  manifest: string;
  crawler: FragmentCrawler;
  expiry: NodeJS.Timeout;
  bytes: number;
};

// A shared budget includes lazily loaded chunks. An outstanding read can
// finish after eviction, but can never charge or remove a newer snapshot.
export function releaseCrawlerCache(maxBytes = 16 * 1024 * 1024) {
  const snapshots = new Map<string, Snapshot>();
  let bytes = 0;

  function discard(key: string) {
    const old = snapshots.get(key);
    if (!old) return;
    clearTimeout(old.expiry);
    bytes -= old.bytes;
    snapshots.delete(key);
  }

  function trim() {
    while (bytes > maxBytes && snapshots.size) discard(snapshots.keys().next().value!);
  }

  return async (directory: string, compressed = false) => {
    const key = compressed ? directory + "\0gz" : directory;
    let manifest: string;
    try {
      manifest = await readFile(join(directory, "manifest.json"), "utf8");
    } catch (error) {
      discard(key);
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    const hit = snapshots.get(key);
    if (hit?.manifest === manifest) {
      snapshots.delete(key);
      snapshots.set(key, hit);
      hit.expiry.refresh();
      return hit.crawler;
    }
    discard(key);
    const read = async (file: string): Promise<Buffer> => {
      const path = join(directory, file);
      const data = compressed ? await decompress(await readFile(path + ".gz")) : await readFile(path);
      const snapshot = snapshots.get(key);
      if (snapshot?.crawler === crawler) {
        snapshot.bytes += data.length;
        bytes += data.length;
        trim();
      }
      return data;
    };
    const addon = process.env.GRAIN_CRAWLER_NATIVE ?? native;
    const crawler: FragmentCrawler = addon
      ? createNativeFragmentCrawler(manifest, read, addon, { adaptive: !process.env.GRAIN_CRAWLER_NATIVE })
      : createFragmentCrawler(manifest, async file => JSON.parse((await read(file)).toString("utf8")));
    const size = Buffer.byteLength(manifest);
    if (size <= maxBytes) {
      snapshots.set(key, { manifest, crawler, bytes: size, expiry: setTimeout(() => discard(key), 60_000).unref() });
      bytes += size;
      trim();
    }
    return crawler;
  };
}
