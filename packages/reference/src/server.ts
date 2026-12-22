import { gunzipSync } from "node:zlib";
import { indexPackage, type PackageIndex } from "@graindoc/crawler";
import { packageIndex } from "./package-index";
import { openPack, type Pack } from "./pack";

function decode(bytes: Uint8Array) {
  return JSON.parse(gunzipSync(bytes, { maxOutputLength: 32 * 1024 * 1024 }).toString("utf8"));
}

/** Open local bytes synchronously. Navigation only requires the index. */
export function openReference(
  input: Uint8Array<ArrayBuffer> | ArrayBuffer | Pack,
  options?: { mode?: "lazy" | "eager" },
): PackageIndex {
  const pack =
    "block" in input ? input : openPack(input instanceof Uint8Array ? input : new Uint8Array(input));
  const { meta } = packageIndex(decode(pack.index));
  return indexPackage(meta, (i) => decode(pack.block(i)), options);
}
