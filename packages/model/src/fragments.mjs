import { decodeCompactIndex } from "./compact-index.mjs";
import { apiExport, diagnostic, packageId, symbol, symbolSummary } from "./validate.mjs";

const decode = input => typeof input === "string" ? JSON.parse(input) : input;
const metaPath = /^packages\/[a-f0-9]{16}-\d+\.json$/;
const chunkPath = /^chunks\/[a-f0-9]{16}-\d+\.json$/;
const file = (value, pattern) => typeof value === "string" && pattern.test(value);

function routeTable(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length > 96) return false;
  return Object.entries(value).every(([key, path]) => {
    try {
      const segments = JSON.parse(key);
      return Array.isArray(segments) && segments.length > 0 && segments.every(s => typeof s === "string")
        && JSON.stringify(segments.map(s => s.replace(/[A-Z]/g, ch => ch.toLowerCase()))) === key
        && file(path, metaPath);
    } catch { return false; }
  });
}

function prefetchTable(value) {
  if (!value || !Array.isArray(value.chunks) || value.chunks.length > 384
    || !value.chunks.every(path => file(path, chunkPath))
    || !value.routes || typeof value.routes !== "object" || Array.isArray(value.routes)) return false;
  const routes = Object.values(value.routes);
  return routes.length <= 96 && routes.every(row => Array.isArray(row) && row.length <= 4
    && row.every(index => Number.isSafeInteger(index) && index >= 0 && index < value.chunks.length));
}

export const isFragmentPath = path => file(path, metaPath) || file(path, chunkPath);

export function parseFragmentManifest(input) {
  const manifest = decode(input);
  if (manifest?.fragment_version !== 1 || manifest?.format_version !== 1) {
    throw new TypeError("Unsupported Grain fragment format");
  }
  if (!Array.isArray(manifest.packages) || !manifest.packages.every(pkg => packageId(pkg?.id)
    && file(pkg.meta, metaPath) && (pkg.index === undefined || (pkg.index !== pkg.meta && file(pkg.index, metaPath)))
    && (pkg.overview === undefined || file(pkg.overview, metaPath))
    && (pkg.prefetch === undefined || prefetchTable(pkg.prefetch))
    && (pkg.routes === undefined || routeTable(pkg.routes)))) {
    throw new TypeError("Invalid Grain fragment package table");
  }
  return manifest;
}

export function parsePackageMeta(input) {
  const meta = decode(input);
  if (!packageId(meta?.id) || typeof meta.language !== "string"
    || !Array.isArray(meta.chunks) || !meta.chunks.every(name => file(name, chunkPath))
    || !Array.isArray(meta.exports) || !Array.isArray(meta.symbols)
    || (meta.diagnostics !== undefined && (!Array.isArray(meta.diagnostics) || !meta.diagnostics.every(diagnostic)))) {
    throw new TypeError("Invalid Grain package metadata");
  }
  if (meta.index_version !== undefined) return decodeCompactIndex(meta);
  if (!meta.exports.every(apiExport) || !meta.symbols.every(item => symbolSummary(item) && item.chunk < meta.chunks.length)) {
    throw new TypeError("Invalid Grain package metadata");
  }
  return meta;
}

export function parseSymbolChunk(input) {
  const chunk = decode(input);
  if (!Array.isArray(chunk) || !chunk.every(symbol)) throw new TypeError("Invalid Grain symbol chunk");
  return chunk;
}
