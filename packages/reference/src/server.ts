import { createPackageView, type FragmentPackage } from "@graindoc/crawler";
import { packageIndex } from "./package-index";
import { inflate, openPack, type Pack } from "./pack";

/** Read the package index now and decompress declaration blocks only when requested. */
export async function openReference(
  input: Uint8Array<ArrayBuffer> | ArrayBuffer | Pack,
): Promise<FragmentPackage> {
  const pack =
    "block" in input ? input : openPack(input instanceof Uint8Array ? input : new Uint8Array(input));
  const { meta } = packageIndex(await inflate(pack.index));
  return createPackageView(meta, (i) => inflate(pack.block(i)));
}
