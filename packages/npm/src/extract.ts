import { parseApiModel, parseSymbolChunk, type ApiModel, type EntryPoint } from "@graindoc/model";
import { npmAddress, validEntry } from "./address.js";
import { extractNpm } from "./compiler.js";
import { resolveNpmRelease } from "./registry.js";

/** Resolve a public npm source once and return an ordinary, portable Grain model. */
export async function extract(source: `npm:${string}`, entry?: string | EntryPoint): Promise<ApiModel> {
  if (!source.startsWith("npm:")) throw Error("Expected an npm: source.");
  const spec = source.slice(4);
  const split = spec.lastIndexOf("@");
  const request =
    split > 0 ? npmAddress(spec.slice(0, split), spec.slice(split + 1)) : npmAddress(spec, "latest");
  const point = typeof entry === "string" ? { path: entry } : entry;
  if (!request || (point && !validEntry(point.path))) throw Error("Invalid npm package or entry point.");
  const id = await resolveNpmRelease(request);
  const { meta, metadata, chunks } = await extractNpm(id, point);
  if (metadata.message) throw Error(metadata.message);
  const { chunks: _files, symbols: _summaries, ...pkg } = meta;
  const symbols = chunks.flatMap((chunk) => parseSymbolChunk(chunk));
  const extensions = { ...pkg.extensions, "grain.npm": metadata };
  return parseApiModel({ format_version: 1, packages: [{ ...pkg, symbols, extensions }] });
}
