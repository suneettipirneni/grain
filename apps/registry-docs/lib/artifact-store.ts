import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";

const compress = promisify(gzip);
const decompress = promisify(gunzip);
const maxRaw = 64 << 20;
const maxObject = 16 << 20;

async function boundedBody(response: Response) {
  const reader = response.body!.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxObject) throw new Error("Oversize object");
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  } finally {
    await reader.cancel();
  }
}

// Only a configured server can read or publish artifacts. Bind the signature
// to the cache key so a response for another version cannot populate this one.
export function artifactStore(key: string) {
  const base = process.env.GRAIN_ARTIFACT_URL;
  const token = process.env.GRAIN_ARTIFACT_TOKEN;
  if (!base || !token || process.env.GRAIN_REGISTRY_OFFLINE === "1") return;
  const url = new URL("v1/" + key, base.endsWith("/") ? base : base + "/");
  if (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1"))
    throw new Error("GRAIN_ARTIFACT_URL requires HTTPS");
  const sign = (data: Buffer) =>
    createHmac("sha256", token)
      .update("v1/" + key)
      .update(data)
      .digest();
  const options = {
    headers: { authorization: "Bearer " + token },
    redirect: "error",
    cache: "no-store",
  } as const;
  return {
    async restore(root: string, directory: string) {
      try {
        const response = await fetch(url, { ...options, signal: AbortSignal.timeout(2500) });
        if (!response.ok) {
          await response.body?.cancel();
          if (response.status === 404) return false;
          throw new Error("Store unavailable");
        }
        const object = await boundedBody(response);
        const data = object.subarray(32);
        if (object.length <= 32 || !timingSafeEqual(object.subarray(0, 32), sign(data)))
          throw new Error("Invalid signature");
        const raw = await decompress(data, { maxOutputLength: maxRaw });
        await mkdir(root, { recursive: true });
        const stage = await mkdtemp(join(root, ".generating-"));
        try {
          if (raw.toString("ascii", 0, 16) !== "SQLite format 3\0") throw Error("Invalid database");
          await writeFile(join(stage, "api.sqlite"), raw);
          await rename(stage, directory);
        } finally {
          await rm(stage, { recursive: true, force: true });
        }
        return true;
      } catch {
        console.warn("[grain] shared artifact unavailable, falling back to local extraction");
        return false;
      }
    },
    async publish(directory: string) {
      const file = join(directory, "api.sqlite");
      if ((await stat(file)).size > maxRaw) throw Error("Oversize release");
      const data = await compress(await readFile(file), { level: 3 });
      if (data.length + 32 > maxObject) throw new Error("Oversize compressed release");
      const response = await fetch(url, {
        ...options,
        method: "PUT",
        body: new Uint8Array(Buffer.concat([sign(data), data])),
        headers: { ...options.headers, "content-type": "application/octet-stream" },
        signal: AbortSignal.timeout(15_000),
      });
      await response.body?.cancel();
      if (!response.ok) throw new Error("Shared artifact upload failed: " + response.status);
    },
  };
}
