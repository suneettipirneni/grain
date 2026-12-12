import { open, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { isFragmentPath } from "@graindocs/model";

const blockSize = 128 * 1024;

function streamFile(handle, size) {
  // Stop at Content-Length without an extra EOF read. Size the Web stream
  // queue in bytes so a slow reader cannot buffer thousands of blocks.
  const end = size > 0n && size <= Number.MAX_SAFE_INTEGER ? Number(size - 1n) : undefined;
  const stream = handle.createReadStream({ highWaterMark: blockSize, end });
  return Readable.toWeb(stream, {
    strategy: { highWaterMark: blockSize, size: chunk => chunk.byteLength },
  });
}

export function createDirectorySource(directory) {
  const rootPath = resolve(directory);
  return async key => {
    if (!isFragmentPath(key) && key !== "manifest.json" && key !== "model.json") return undefined;
    let handle;
    try {
      const root = await realpath(rootPath);
      const file = await realpath(resolve(root, key));
      const path = relative(root, file);
      if (path === ".." || path.startsWith(".." + sep) || isAbsolute(path)) return undefined;

      handle = await open(file, "r");
      const info = await handle.stat({ bigint: true });
      if (!info.isFile()) {
        await handle.close();
        return undefined;
      }
      return {
        size: info.size,
        etag: `W/"${info.mtimeNs}-${info.size}"`,
        body: () => streamFile(handle, info.size),
        close: () => handle.close(),
      };
    } catch (error) {
      await handle?.close();
      if (error.code === "ENOENT" || error.code === "ENOTDIR" || error.code === "ELOOP") return undefined;
      throw error;
    }
  };
}
