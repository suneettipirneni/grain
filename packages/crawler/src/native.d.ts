import type { FragmentCrawler } from "@graindocs/crawler";
import type { Buffer } from "node:buffer";

/** For private registry caches and a trusted, locally built Node-API addon. */
export function createNativeFragmentCrawler(
  input: unknown,
  read: (relativePath: string, allowMissing?: boolean) => Promise<Buffer>,
  addonPath: string,
  /** Prefer JS for small indexes and export tables dominated by full objects. */
  options?: { adaptive?: boolean },
): FragmentCrawler;
