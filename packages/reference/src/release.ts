import DataLoader from "dataloader";
import type { PackageMetadata, Export, Declaration } from "@graindoc/crawler/aql";
import { createPackageView } from "@graindoc/crawler";
import type { PackageId } from "@graindoc/model";
import { address, exactVersion } from "../../../apps/registry-docs/lib/address";
import type { Details, Release } from "../../../apps/registry-docs/lib/types";

export type Reference = { release: Release; details: Details; latestUntil?: number };

/** The renderer needs summaries and export edges. Declaration bodies stay in the database. */
export type ReferenceRows = {
  pkg: PackageId & { metadata?: PackageMetadata };
  exports: Pick<Export, "path" | "symbolId" | "entryPoint" | "conditions">[];
  declarations: Pick<
    Declaration,
    | "symbolId"
    | "id"
    | "name"
    | "path"
    | "parent"
    | "kind"
    | "visibility"
    | "release"
    | "hidden"
    | "overload"
  >[];
};

export function fromRows({ pkg, exports, declarations }: ReferenceRows): Reference {
  const { name, version, ecosystem, metadata } = pkg;
  const id = { name, version, ecosystem };
  const bindings = Map.groupBy(declarations, (row) => row.symbolId);
  const meta = {
    id,
    language: "typescript",
    symbols: declarations,
    exports: exports.flatMap(({ path, symbolId, entryPoint, conditions }) =>
      (bindings.get(symbolId) ?? []).map((row) => ({
        path,
        entry_point: { path: entryPoint, conditions },
        target: { absolute: true, target: row.id, kind: row.kind, path: row.path, overload: row.overload },
      })),
    ),
    extensions: { registry: { entry_points: metadata?.points ?? [{ path: "." }] } },
  };
  return reference(meta, metadata ?? { dependencies: {}, details: {} });
}

function reference(
  meta: import("@graindoc/model").PackageMeta,
  info: Pick<PackageMetadata, "dependencies" | "details">,
) {
  const { id } = meta;
  const view = createPackageView(meta, () => {
    throw Error("Missing declaration reader");
  });
  const dependencies = Object.entries(info.dependencies).flatMap(([alias, range]) => {
    const to = address(alias, exactVersion(range) ? range : "latest");
    return to ? [{ from: id, alias, to }] : [];
  });
  return { release: { id, view, graph: { dependencies } }, details: info.details };
}

// Keep declaration promises private to the current render.
export type Decorate = (id: PackageId, row: import("@graindoc/model").Symbol) => void;
/** Attach an exact-ID batch reader. The optional first row comes from the route lookup. */
export function bindDeclarations(
  index: Reference,
  read: (ids: string[]) => Promise<import("@graindoc/model").Symbol[]>,
  { initial, decorate }: { initial?: import("@graindoc/model").Symbol; decorate?: Decorate } = {},
): Reference {
  const loader = new DataLoader<string, import("@graindoc/model").Symbol>(
    async (ids) => {
      const declarations = await read([...ids]);
      const byId = new Map(declarations.map((declaration) => [declaration.id, declaration]));
      return ids.map((id) => {
        const row = byId.get(id);
        if (!row) return Error("Unknown declaration");
        decorate?.(index.release.id, row);
        return row;
      });
    },
    { maxBatchSize: 256, cache: false, batchScheduleFn: (run) => queueMicrotask(run) },
  );
  if (!initial) return stableReference(index, (id) => loader.load(id));
  const first = Object.assign(Promise.resolve(initial), { status: "fulfilled", value: initial });
  return stableReference(index, (id) => (initial.id === id ? first : loader.load(id)));
}

export function stableReference(index: Reference, read: Reference["release"]["view"]["symbol"]) {
  const view = { ...index.release.view };
  // React.use needs the same thenable on retries. Mark loader results as
  // fulfilled before starting a view transition so they never suspend again.

  const pending = new Map<string, ReturnType<typeof read>>();
  view.symbol = (key) => {
    const existing = pending.get(key);
    if (existing) return existing;
    const result = read(key);
    pending.set(key, result);
    result.then(
      (value) => {
        Object.assign(result, { status: "fulfilled", value });
      },
      () => pending.delete(key),
    );
    return result;
  };
  return { ...index, release: { ...index.release, view } };
}
