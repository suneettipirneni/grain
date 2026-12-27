import { exactVersion } from "../../../apps/registry-docs/lib/address";
import { fetchManifest, releaseManifest } from "./manifest";
import { parseApiModel } from "@graindoc/model";
import { download } from "../../../apps/registry-docs/client/npm/archive";
import { choose, entries, type Manifest } from "../../../apps/registry-docs/client/npm/entries";
import type { Pin } from "./paths";

type Binding = { memory: WebAssembly.Memory; reserve(size: number): number; generate(): number };
function compile(wasm: WebAssembly.Module, input: unknown) {
  // Each request owns its linear memory and virtual filesystem. Only the
  // compiled module is shared. The extractor has no filesystem or network.
  let binding: Binding;
  const wasi = {
    environ_sizes_get(count: number, size: number) {
      const data = new DataView(binding.memory.buffer);
      data.setUint32(count, 0, true);
      data.setUint32(size, 0, true);
      return 0;
    },
    environ_get() {
      return 0;
    },
    fd_prestat_get() {
      return 8;
    },
    random_get(ptr: number, size: number) {
      crypto.getRandomValues(new Uint8Array(binding.memory.buffer, ptr, size));
      return 0;
    },
    clock_time_get(_id: number, _precision: bigint, ptr: number) {
      new DataView(binding.memory.buffer).setBigUint64(ptr, BigInt(Date.now()) * 1000000n, true);
      return 0;
    },
    proc_exit() {
      throw Error("Extractor stopped");
    },
  };
  binding = new WebAssembly.Instance(wasm, {
    wasi_snapshot_preview1: new Proxy(wasi, { get: (obj, k) => Reflect.get(obj, k) ?? (() => 52) }),
  }).exports as unknown as Binding;
  const bytes = new TextEncoder().encode(JSON.stringify(input));
  const ptr = binding.reserve(bytes.length);
  new Uint8Array(binding.memory.buffer, ptr, bytes.length).set(bytes);
  const size = binding.generate();
  const output = binding.reserve(size);
  const result = JSON.parse(new TextDecoder().decode(new Uint8Array(binding.memory.buffer, output, size)));
  if (result.error) throw Error(result.error);
  return parseApiModel(result);
}
export async function extractPackage(
  wasm: WebAssembly.Module,
  pkg: Pin,
  input?: Manifest,
  mark: (label: string) => void = () => {},
) {
  const name = pkg.name;
  if (!exactVersion(pkg.version)) throw Error("Expected an exact release");
  const manifest = input ? releaseManifest(name, input) : await fetchManifest(name, pkg.version);
  if (manifest.name !== name || manifest.version !== pkg.version) throw Error("Wrong npm release");
  const sources: Record<string, string> = Object.create(null);
  const files = await download(manifest.dist, (path, text) => {
    sources[path] = text;
  });
  // No map and no known source layout means there is nothing extra to parse.
  const useDocs =
    pkg.includeSources ||
    Object.keys(sources).some((path) => path.endsWith(".map")) ||
    Object.values(files).some((text) => text.includes("sourceMappingURL=data:"));
  mark("archive");
  const points = entries(manifest, files);
  const entry = choose(points, { path: pkg.entry });
  if (!entry) throw Error("No declaration entry");
  const model = compile(wasm, {
    name,
    version: pkg.version,
    entry: entry.file,
    files,
    sources: useDocs ? sources : undefined,
  });
  const [api] = model.packages;
  for (const item of api.exports) item.entry_point ??= { path: pkg.entry };
  api.extensions = {
    ...api.extensions,
    "grain.npm": {
      entry: pkg.entry,
      points: points.map((p) => p.point),
      dependencies: manifest.dependencies ?? {},
      details: {
        description: manifest.description,
        license: manifest.license,
        homepage: manifest.homepage,
        repository: (typeof manifest.repository === "string"
          ? manifest.repository
          : manifest.repository?.url
        )
          ?.replace(/^git\+/, "")
          .replace(/\.git$/, ""),
      },
    },
  };
  return model;
}
