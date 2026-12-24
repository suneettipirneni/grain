import type { Manifest } from "../../../apps/registry-docs/client/npm/entries";
import { exactVersion } from "../../../apps/registry-docs/lib/address";
export type ReleaseManifest = Manifest & { integrity: string };
export function releaseManifest(name: string, manifest: Manifest): ReleaseManifest {
  if (manifest.name !== name || !exactVersion(manifest.version)) throw Error("Unexpected npm release");
  const dist = manifest.dist;
  let integrity = dist.integrity;
  if (!integrity && dist.shasum && /^[a-f0-9]{40}$/i.test(dist.shasum)) {
    const bytes = dist.shasum.match(/../g)!.map((hex) => parseInt(hex, 16));
    integrity = "sha1-" + btoa(String.fromCharCode(...bytes));
  }
  if (!integrity || !/^sha(?:512|384|256|1)-[a-zA-Z0-9+/]{27,86}={0,2}$/.test(integrity))
    throw Error("Missing npm archive integrity");
  // download() checks this exact digest before any source is parsed.
  return { ...manifest, integrity, dist: { ...dist, integrity } };
}

export function revision(release: ReleaseManifest) {
  return release.version + "@" + release.integrity;
}
export async function fetchManifest(name: string, version: string) {
  if (version !== "latest" && !exactVersion(version)) throw Error("Expected an exact release");
  const response = await fetch("https://registry.npmjs.org/" + encodeURIComponent(name) + "/" + version, {
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error("npm metadata unavailable (" + response.status + ")");
  const manifest: Manifest = await response.json();
  if (manifest.name !== name || (version !== "latest" && manifest.version !== version))
    throw Error("Unexpected npm release");
  return releaseManifest(name, manifest);
}
