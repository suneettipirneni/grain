import type { PackageId, PackageMeta, SymbolSummary, EntryPoint } from "@graindoc/model";
import type { Details } from "../../../apps/registry-docs/lib/types";

type Summary = [
  string,
  string,
  string,
  string[],
  string | null,
  SymbolSummary["visibility"],
  SymbolSummary["release"],
  boolean,
  number | null,
];
type Metadata = [
  PackageId,
  PackageMeta["exports"],
  Summary[],
  number,
  { entry: string; points: EntryPoint[]; details: Details; dependencies: Record<string, string> },
];

export function packageIndex(input: unknown) {
  const [id, exports, rows, size, info] = input as Metadata;
  if (!Number.isSafeInteger(size) || size < 1) throw Error("Invalid package block size");
  const symbols = rows.map(([id, name, kind, path, parent, visibility, release, hidden, overload], i) => ({
    id,
    name,
    kind,
    path,
    parent: parent ?? undefined,
    visibility,
    release,
    hidden,
    overload: overload ?? undefined,
    chunk: Math.floor(i / size),
  }));
  const chunks = Array.from(
    { length: Math.ceil(rows.length / size) },
    (_, i) => "chunks/0000000000000000-" + i + ".json",
  );
  const meta = {
    id,
    language: "typescript",
    symbols,
    chunks,
    exports: exports.map((e) => ({ ...e, entry_point: e.entry_point ?? { path: info.entry } })),
    extensions: { registry: { entry_points: info.points } },
  };
  return { meta, info };
}
