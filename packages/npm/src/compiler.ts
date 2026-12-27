import type { PackageId, EntryPoint, Package } from "@graindoc/model";
import { npmAddress, exactVersion } from "./address.js";
import { choose } from "./entries.js";
import type { NpmMetadata } from "./database.js";
import { source } from "./source.js";

export interface Snapshot {
  metadata: NpmMetadata;
  pkg: Package;
}

export let compilerStatus: "available" | "trapped" = "available";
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
      pkg: { id, language: "typescript", symbols: [], exports: [] },
    };
  }
  if (!selected)
    return empty(
      point
        ? "This declaration entry is unavailable."
        : "This package has no supported TypeScript declarations.",
    );
  let pkgModel;

  if (compilerStatus === "available") {
    try {
      const { extract } = await import("@graindoc/wasm");
      const model = await extract({
        name: id.name,
        version: id.version,
        files,
        entry: selected.file,
      });
      pkgModel = model.packages[0];
    } catch (error) {
      // Do not reuse a trapped WASI instance.
      if (error instanceof RangeError || error instanceof WebAssembly.RuntimeError) compilerStatus = "trapped";
    }
  }
  if (!pkgModel?.exports.length) {
    const { fallback } = await import("./typescript-fallback.js");
    pkgModel = fallback(id, selected.file, files);
    metadata.simplified = true;
  }
  if (!pkgModel?.exports.length) return empty("No public declarations were found for this entry.");
  for (const item of pkgModel.exports) item.entry_point = selected.point;
  return { metadata, pkg: { ...pkgModel, id } };
}
