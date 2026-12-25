import type { PackageId } from "@graindoc/model";
import { npmAddress, exactVersion } from "./address.js";
import type { Manifest } from "./entries.js";

export async function request(name: string, version?: string) {
  const path = version
    ? encodeURIComponent(name) + "/" + encodeURIComponent(version)
    : encodeURIComponent(name);
  return fetch("https://registry.npmjs.org/" + path, {
    signal: AbortSignal.timeout(version ? 15000 : 10000),
    credentials: "omit",
    redirect: "error",
  });
}

export async function metadata(id: PackageId) {
  const response = await request(id.name, id.version);
  if (!response.ok) throw Error("npm could not find " + id.name + "@" + id.version + ".");
  const pkg = (await response.json()) as Manifest;
  if (
    pkg.name !== id.name ||
    !exactVersion(pkg.version) ||
    (exactVersion(id.version) && pkg.version !== id.version)
  )
    throw Error("Unexpected npm release.");
  return pkg;
}

export async function resolveNpmRelease(id: PackageId): Promise<PackageId> {
  if (!npmAddress(id.name, id.version, id.ecosystem)) throw Error("Invalid npm package.");
  if (exactVersion(id.version)) return id;
  const { version } = await metadata(id);
  return { ...id, version };
}
