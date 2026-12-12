import type { GrainServerOptions } from "./index.js";

export interface GrainR2Bucket {
  get(key: string): Promise<{
    size: number;
    httpEtag: string;
    body: ReadableStream;
    text(): Promise<string>;
  } | null>;
  head?(key: string): Promise<{ httpEtag: string } | null>;
  put?(key: string, content: string, options: { onlyIf: Headers }): Promise<{ httpEtag: string } | null>;
}

export interface CloudflareWorkerOptions<Binding extends string, Secret extends string> extends Omit<GrainServerOptions, "source"> {
  /** R2 binding name in Wrangler. Defaults to GRAIN_DOCS. */
  binding?: Binding;
  /** R2 object prefix that contains manifest.json. Defaults to the bucket root. */
  prefix?: string;
  /** Enable POST /publish with the token read from this Worker secret. */
  publishTokenBinding?: Secret;
  /** Cache public, immutable fragments in the Cloudflare data center. Defaults to false. */
  cacheImmutable?: boolean;
}

export function createCloudflareWorker<const Binding extends string = "GRAIN_DOCS", const Secret extends string = never>(
  options?: CloudflareWorkerOptions<Binding, Secret>,
): {
  fetch(
    request: Request,
    env: Record<Binding, GrainR2Bucket> & Record<Secret, string>,
    context?: { waitUntil(promise: Promise<unknown>): void },
  ): Promise<Response>;
};
