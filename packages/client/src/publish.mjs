import { packageCoordinate, parseFragmentManifest, parsePackageMeta } from "@graindocs/model";
import { artifactBase } from "./url.mjs";

export async function publishApiChanges(baseUrl, read, { token, fetch: fetchArtifact = globalThis.fetch, signal } = {}) {
  if (!token) throw new TypeError("Grain publishing requires a bearer token");
  const base = artifactBase(new URL(baseUrl));
  const url = path => new URL(path, base);
  const get = path => fetchArtifact(url(path), { signal });
  const remote = await get("manifest.json");
  if (!remote.ok && remote.status !== 404) throw new Error(`Could not load the remote manifest (HTTP ${remote.status})`);
  const previous = remote.ok ? parseFragmentManifest(await remote.text()) : undefined;
  const etag = remote.headers.get("ETag");
  if (previous && !etag) throw new Error("The remote Grain manifest has no ETag");

  const manifest = await read("manifest.json");
  const next = parseFragmentManifest(manifest);
  const previousById = new Map(previous?.packages.map(entry => [packageCoordinate(entry.id), entry]));
  const present = new Set(previous?.packages.flatMap(entry => [entry.meta, entry.index, entry.overview, ...Object.values(entry.routes ?? {})]));
  const changed = next.packages.filter(entry => !present.has(entry.meta) || (entry.index && !present.has(entry.index)));
  const previousIndexes = new Map();
  const canPatchIndexes = remote.headers.get("Grain-Publish-Index-Patches") === "1";
  async function openPrevious(path) {
    if (!path || previousIndexes.has(path)) return;
    const response = await get(path);
    if (!response.ok) throw new Error(`Could not load ${path} (HTTP ${response.status})`);
    const old = JSON.parse(await response.text());
    previousIndexes.set(path, old);
    for (const chunk of parsePackageMeta(old).chunks) present.add(chunk);
  }
  for (const entry of changed) {
    const old = previousById.get(packageCoordinate(entry.id));
    if (!old) continue;
    await openPrevious(old.index ?? old.meta);
    if (canPatchIndexes && entry.meta !== old.meta) await openPrevious(old.meta);
  }

  const files = new Map();
  const indexes = [];
  for (const entry of changed) {
    const oldEntry = previousById.get(packageCoordinate(entry.id));
    for (const field of ["meta", "index"]) {
      const path = entry[field];
      if (!path || present.has(path) || files.has(path)) continue;
      const text = await read(path);
      const meta = parsePackageMeta(text);
      const previousPath = oldEntry?.[field];
      const old = previousIndexes.get(previousPath);
      if (canPatchIndexes && old && JSON.stringify({ ...old, chunks: meta.chunks }) === text) {
        indexes.push([path, previousPath, meta.chunks]);
      } else {
        files.set(path, text);
      }
      present.add(path);
      for (const chunk of meta.chunks) {
        if (!present.has(chunk) && !files.has(chunk)) files.set(chunk, await read(chunk));
      }
    }
  }
  // Route indexes can change independently of the canonical index, for example
  // when a publisher upgrades its page selection policy.
  for (const entry of next.packages) {
    for (const path of [entry.overview, ...Object.values(entry.routes ?? {})].filter(Boolean)) {
      if (!present.has(path) && !files.has(path)) files.set(path, await read(path));
    }
  }
  const response = await fetchArtifact(url("publish"), {
    method: "POST",
    headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ version: 1, base: previous ? etag : null, manifest, files: [...files], ...(indexes.length ? { indexes } : {}) }),
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error ?? "Could not publish Grain updates"), { status: response.status });
  return result;
}
