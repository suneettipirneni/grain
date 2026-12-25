import { typescriptSignature } from "@graindoc/model/typescript";

// A browser cannot spawn the CLI's Node bridge. WASI walks links and enforces
// the native limits. Only a requested display view loads the TypeScript parser.
const memberKinds = new Set([
  "method",
  "property",
  "call-signature",
  "index-signature",
  "constructor",
  "getter",
  "setter",
]);

export async function typeView(model, id, { mode = "expand", depth = 6 } = {}) {
  if (mode !== "expand" && mode !== "simplify") throw TypeError("Unknown TypeScript view");
  if (!Number.isInteger(depth) || depth < 1 || depth > 6) throw RangeError("Invalid type depth");
  const { default: binding } = await import("#binding");
  const rows = JSON.parse(binding.typeView(JSON.stringify(model), id));
  const index = new Map(rows.map((row) => [row.id, row]));
  const members = Map.groupBy(
    rows.filter((row) => memberKinds.has(row.kind)),
    (row) => row.parent,
  );
  const { default: ts } = await import("typescript");
  return typescriptSignature(
    ts,
    index.get(id),
    mode,
    (ref) => index.get(ref.target),
    (owner) => members.get(owner.id) ?? [],
    depth,
  );
}
