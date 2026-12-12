import { isFragmentPath, packageCoordinate, parseFragmentManifest, parsePackageMeta, parseSymbolChunk } from "@graindocs/model";
import { sameJson, validateOverviewIndex, validateRouteIndex } from "./publish-validation.mjs";

const encoder = new TextEncoder();
const hash = token => crypto.subtle.digest("SHA-256", encoder.encode(token));

async function authorized(request, token) {
  const header = request.headers.get("Authorization");
  if (!header?.startsWith("Bearer ")) return false;
  const [actual, expected] = await Promise.all([hash(header.slice(7)), hash(token)]);
  const a = new Uint8Array(actual);
  const b = new Uint8Array(expected);
  return a.reduce((difference, value, i) => difference | (value ^ b[i]), 0) === 0;
}

function reply(status, value) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

function filesOf(files) {
  if (!Array.isArray(files)) throw new TypeError("Expected fragment updates");
  const result = new Map();
  for (const file of files) {
    if (!Array.isArray(file) || file.length !== 2) throw new TypeError("Invalid update");
    addFile(result, ...file);
  }
  return result;
}

function addFile(files, path, text) {
  if (!isFragmentPath(path) || typeof text !== "string" || files.has(path)) throw new TypeError("Invalid fragment path");
  const bytes = encoder.encode(text);
  let hash = 0xcbf29ce484222325n;
  for (const byte of bytes) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  const name = `${hash.toString(16).padStart(16, "0")}-${bytes.length}.json`;
  if (!path.endsWith("/" + name)) throw new TypeError(`Wrong digest for ${path}`);
  if (path.startsWith("chunks/")) parseSymbolChunk(text);
  else parsePackageMeta(text);
  files.set(path, text);
}

async function patchIndexes(indexes, current, files, store) {
  if (!Array.isArray(indexes)) throw new TypeError("Invalid package index updates");
  const previous = new Set(current?.packages.flatMap(entry => [entry.meta, entry.index].filter(Boolean)));
  for (const patch of indexes) {
    if (!Array.isArray(patch) || patch.length !== 3) throw new TypeError("Invalid package index update");
    const [path, source, chunks] = patch;
    if (!isFragmentPath(path) || !path.startsWith("packages/") || !previous.has(source)) {
      throw new TypeError("Index patch requires a package index in the previous manifest");
    }
    const record = await store.read(source);
    if (!record) throw new TypeError(`Missing package index ${source}`);
    const original = JSON.parse(record.text);
    addFile(files, path, JSON.stringify({ ...original, chunks }));
  }
}

async function invalidDataset(manifest, files, current, store) {
  const packages = new Set();
  const previous = new Map(current?.packages.map(entry => [packageCoordinate(entry.id), entry]));
  const allowed = new Set();
  for (const entry of manifest.packages) {
    const coordinate = packageCoordinate(entry.id);
    if (packages.has(coordinate)) return `Duplicate package ${coordinate}`;
    packages.add(coordinate);
    const old = previous.get(coordinate);
    const unchangedIndexes = old?.meta === entry.meta && old.index === entry.index;
    const unchangedHints = !entry.prefetch || sameJson(old.prefetch, entry.prefetch);
    const unchangedRoutes = old?.overview === entry.overview && sameJson(old?.routes ?? {}, entry.routes ?? {});
    if (unchangedIndexes && unchangedHints && unchangedRoutes) continue;
    async function load(path) {
      const text = files.get(path) ?? (await store.read(path))?.text;
      if (!text) throw new TypeError(`Missing ${path}`);
      allowed.add(path);
      return JSON.parse(text);
    }
    const legacy = await load(entry.meta);
    if (legacy.index_version !== undefined) return `Expected a legacy package index for ${coordinate}`;
    const pkg = parsePackageMeta(legacy);
    if (packageCoordinate(pkg.id) !== coordinate) return `Package ID does not match metadata for ${coordinate}`;
    if (entry.prefetch) {
      const chunks = new Set(pkg.chunks);
      if (!entry.prefetch.chunks.every(path => chunks.has(path))) {
        return `Prefetch references a chunk outside ${coordinate}`;
      }
    }
    for (const [key, path] of Object.entries(entry.routes ?? {})) {
      const route = parsePackageMeta(await load(path));
      validateRouteIndex(pkg, route, key);
    }
    if (entry.overview) validateOverviewIndex(pkg, parsePackageMeta(await load(entry.overview)));
    if (unchangedIndexes) continue;
    if (entry.index) {
      const compact = await load(entry.index);
      if (compact.index_version !== 1 || !sameJson(pkg, parsePackageMeta(compact))) {
        return `Compact and legacy package indexes disagree for ${coordinate}`;
      }
    }
    for (const path of pkg.chunks) {
      if (allowed.has(path)) continue;
      allowed.add(path);
      if (!files.has(path) && !await store.has(path)) return `Missing ${path}`;
    }
  }
  for (const path of files.keys()) {
    if (!allowed.has(path)) return `Unexpected update for ${path}`;
  }
}

export function createGrainPublishHandler({ store, token }) {
  if (!token) throw new TypeError("Grain publishing requires a bearer token");
  return async request => {
    if (request.method !== "POST") return reply(405, { error: "Method not allowed" });
    if (!await authorized(request, token)) return reply(401, { error: "Unauthorized" });

    let update, manifest, files;
    try {
      update = await request.json();
      if (update.version !== 1 || (update.base !== null && typeof update.base !== "string")) {
        throw new TypeError("Invalid Grain publish request");
      }
      if (typeof update.manifest !== "string") throw new TypeError("Expected a manifest");
      manifest = parseFragmentManifest(update.manifest);
      files = filesOf(update.files);
    } catch (error) {
      return reply(400, { error: error.message });
    }

    const previous = await store.read("manifest.json");
    if (previous?.text === update.manifest) return reply(200, { etag: previous.etag, changed: 0 });
    if ((previous?.etag ?? null) !== update.base) return reply(409, { error: "Manifest changed. Fetch it and retry." });
    const current = previous && parseFragmentManifest(previous.text);
    try {
      await patchIndexes(update.indexes ?? [], current, files, store);
      const invalid = await invalidDataset(manifest, files, current, store);
      if (invalid) return reply(400, { error: invalid });
    } catch (error) {
      if (error instanceof TypeError || error instanceof SyntaxError) return reply(400, { error: error.message });
      throw error;
    }

    for (const [path, text] of files) {
      if (!await store.putFragment(path, text)) return reply(409, { error: `Fragment collision at ${path}` });
    }
    const etag = await store.commitManifest(update.manifest, update.base);
    if (!etag) return reply(409, { error: "Manifest changed. Fetch it and retry." });
    return reply(200, { etag, changed: files.size });
  };
}
