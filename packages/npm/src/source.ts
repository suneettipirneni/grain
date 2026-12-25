import type { PackageId } from "@graindoc/model";
import { request, metadata } from "./registry.js";
import maxSatisfying from "semver/ranges/max-satisfying.js";
import { download } from "./archive.js";
import { entries, type Manifest } from "./entries.js";

async function companion(id: PackageId) {
  const name = "@types/" + id.name.replace(/^@/, "").replace("/", "__");
  const response = await request(name);
  if (!response.ok) return;
  const data = (await response.json()) as { versions: Record<string, Manifest> };
  const versions = Object.keys(data.versions ?? {});
  const [major, minor] = id.version.split(".");
  const version =
    maxSatisfying(versions, major + "." + minor + ".x") ?? maxSatisfying(versions, major + ".x");
  if (version && data.versions[version].name === name && data.versions[version].version === version)
    return data.versions[version];
}

export async function source(id: PackageId) {
  const pkg = await metadata(id);
  let files = await download(pkg.dist);
  let provider = pkg;
  if (!Object.keys(files).length && !id.name.startsWith("@types/")) {
    const types = await companion(id);
    if (types) {
      provider = types;
      files = await download(provider.dist);
    }
  }
  return { pkg, provider, files, list: entries(provider, files) };
}
