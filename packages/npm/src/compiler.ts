import type { PackageId, EntryPoint, PackageMeta } from "@graindoc/model";
import { npmAddress, exactVersion } from "./address.js";
import { choose } from "./entries.js";
import type { NpmMetadata } from "./database.js";
import { source } from "./source.js";

export interface Snapshot {
  metadata: NpmMetadata;
  meta: PackageMeta;
  chunks: string[];
}

export let exhausted = false;
// Keep one source tree for switching subpaths, never a complete history of archives.
let last: { name: string; version: string; pending: ReturnType<typeof source> } | undefined;
function safeLink(value?: string) {
  return typeof value === "string" && /^https?:\/\//i.test(value) ? value : undefined;
}

export async function extractNpm(id: PackageId, point?: EntryPoint): Promise<Snapshot> {
  if (!npmAddress(id.name, id.version, id.ecosystem) || !exactVersion(id.version))
    throw Error("Expected an exact npm release.");
  if (!last || last.name !== id.name || last.version !== id.version) {
    const pending = source(id);
    last = { ...id, pending };
    pending.catch(() => {
      if (last?.pending === pending) last = undefined;
    });
  }
  const { pkg, provider, files, list } = await last.pending;
  const repo = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
  const details = {
    description: typeof pkg.description === "string" ? pkg.description.slice(0, 500) : undefined,
    license: typeof pkg.license === "string" ? pkg.license.slice(0, 80) : undefined,
    homepage: safeLink(pkg.homepage),
    repository: safeLink(
      typeof repo === "string" ? repo.replace(/^git\+/, "").replace(/\.git$/, "") : undefined,
    ),
  };
  const selected = choose(list, point);
  const metadata: NpmMetadata = {
    details,
    dependencies: { ...provider.dependencies, ...pkg.dependencies },
    entry: selected?.point.path ?? point?.path ?? ".",
    points: list.map((item) => item.point),
    declarations: provider === pkg ? undefined : { name: provider.name, version: provider.version },
  };
  function empty(message: string): Snapshot {
    return {
      metadata: { ...metadata, message },
      chunks: [],
      meta: { id, language: "typescript", symbols: [], exports: [], chunks: [] },
    };
  }
  if (!selected)
    return empty(
      point
        ? "This declaration entry is unavailable."
        : "This package has no supported TypeScript declarations.",
    );
  let pkgModel;

  if (!exhausted) {
    try {
      const { generate } = await import("@graindoc/wasm");
      const { model } = await generate({
        name: id.name,
        version: id.version,
        files,
        entry: selected.file,
      });
      pkgModel = model.packages[0];
    } catch (error) {
      // Do not reuse a trapped WASI instance.
      if (error instanceof RangeError || error instanceof WebAssembly.RuntimeError) exhausted = true;
    }
  }
  if (!pkgModel?.exports.length) {
    const { fallback } = await import("./typescript-fallback.js");
    pkgModel = fallback(id, selected.file, files);
    metadata.simplified = true;
  }
  if (!pkgModel?.exports.length) return empty("No public declarations were found for this entry.");
  // Keep serialized declaration bodies off the render path. The browser
  // crawler parses only the blocks required for the current symbol.
  const chunks: string[] = [];
  const names: string[] = [];
  const symbols = pkgModel.symbols.map(
    ({ id, kind, name, path, parent, visibility, release, hidden, overload }, i) => {
      const chunk = Math.floor(i / 64);
      if (i % 64 === 0) {
        chunks.push(JSON.stringify(pkgModel.symbols.slice(i, i + 64)));
        names.push("chunks/0000000000000000-" + chunk + ".json");
      }
      return { id, kind, name, path, parent, visibility, release, hidden, overload, chunk };
    },
  );
  for (const item of pkgModel.exports) item.entry_point = selected.point;
  return {
    metadata,
    chunks,
    meta: {
      id,
      language: pkgModel.language,
      exports: pkgModel.exports,
      symbols,
      chunks: names,
      extensions: pkgModel.extensions,
    },
  };
}
