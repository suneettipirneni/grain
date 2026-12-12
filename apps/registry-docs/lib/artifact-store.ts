import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { isFragmentPath, parseFragmentManifest } from "@graindocs/model";

const compress = promisify(gzip);
const decompress = promisify(gunzip);
const maxRaw = 64 << 20;
const maxObject = 16 << 20;
const maxFiles = 4096;

async function batches<T>(items: T[], visit: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += 16) {
    // Finish all writes in a batch before cleaning up a failed staging directory.
    const results = await Promise.allSettled(items.slice(i, i + 16).map(visit));
    for (const result of results) if (result.status === "rejected") throw result.reason;
  }
}

// One object per extraction, even when it has thousands of small chunks. A
// length table followed by raw bytes keeps JSON out of the compression loop.
async function pack(directory: string) {
  const files = ["manifest.json", "dependencies.json"];
  for (const group of ["packages", "chunks"]) {
    for (const file of await readdir(
      /*turbopackIgnore: true*/ join(/*turbopackIgnore: true*/ directory, group),
    )) {
      const path = group + "/" + file;
      if (isFragmentPath(path)) files.push(path);
    }
  }
  if (files.length > maxFiles) throw new Error("Too many release files");
  let size = 0;
  const parts = new Map<string, Buffer>();
  await batches(files, async (file) => {
    const path = join(/*turbopackIgnore: true*/ directory, file);
    size += (await stat(path)).size;
    if (size > maxRaw) throw new Error("Oversize release");
    parts.set(file, await readFile(path));
  });
  const table = files.map((file) => [file, parts.get(file)!.length]);
  const header = Buffer.from(JSON.stringify(table) + "\n");
  if (size + header.length > maxRaw) throw new Error("Oversize release");
  return compress(Buffer.concat([header, ...files.map((file) => parts.get(file)!)]), { level: 3 });
}

async function unpack(bytes: Buffer, stage: string) {
  const end = bytes.indexOf(10);
  if (end < 0 || end > 512 * 1024) throw new Error("Bad release header");
  const table = JSON.parse(bytes.toString("utf8", 0, end));
  if (!Array.isArray(table) || table.length > maxFiles) throw new Error("Bad file count");
  let offset = end + 1;
  const files = new Map<string, Buffer>();
  for (const [file, size] of table) {
    if (
      !(file === "manifest.json" || file === "dependencies.json" || isFragmentPath(file)) ||
      files.has(file) ||
      !Number.isSafeInteger(size) ||
      size <= 0 ||
      size > bytes.length - offset
    )
      throw new Error("Bad release file");
    files.set(file, bytes.subarray(offset, offset + size));
    offset += size;
  }
  const manifest = parseFragmentManifest(files.get("manifest.json")?.toString());
  if (
    offset !== bytes.length ||
    manifest.packages.length !== 1 ||
    !files.has(manifest.packages[0].meta) ||
    !files.has("dependencies.json")
  )
    throw new Error("Incomplete release");
  await mkdir(join(stage, "chunks"));
  await mkdir(join(stage, "packages"));
  await batches([...files], ([file, body]) => writeFile(join(stage, file), body, { flag: "wx" }));
}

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
          await unpack(raw, stage);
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
      const data = await pack(directory);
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
