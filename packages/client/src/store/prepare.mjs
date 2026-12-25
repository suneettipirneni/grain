import { indexPackage } from "@graindoc/crawler";
import { surface } from "./surface.mjs";
import { packageCoordinate, parseApiModel } from "@graindoc/model";

// Build the public route index using the same binding and visibility rules as relational AQL.
// All validation and asynchronous work finishes before the caller's write transaction.
export async function prepareModel(input) {
  const { packages } = parseApiModel(structuredClone(input));
  return Promise.all(
    packages.map(async (pkg) => {
      const { symbols, ...meta } = pkg;
      const alias = packageCoordinate(pkg.id);
      const bodies = symbols.map((row) => JSON.stringify(row));
      meta.chunks = symbols.map((_, i) => "chunks/0000000000000000-" + i + ".json");
      meta.symbols = symbols.map(
        ({ id, name, kind, parent, path, hidden, visibility, release, overload }, chunk) => ({
          id,
          name,
          kind,
          parent,
          path,
          hidden,
          visibility,
          release,
          overload,
          chunk,
        }),
      );
      const view = indexPackage(meta, (i) => [symbols[i]]);
      const index = await surface(view);
      const navigation = JSON.stringify(meta);
      const bytes = new TextEncoder().encode(JSON.stringify(pkg));
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const fingerprint = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("");
      const points = [
        ...new Set(
          pkg.exports.map((item) => {
            const { path = ".", conditions = [] } = item.entry_point ?? {};
            return JSON.stringify([path, [...new Set(conditions)].sort()]);
          }),
        ),
      ].sort();
      const key = JSON.stringify([alias, points]);
      return { key, alias, fingerprint, navigation, bodies, symbols, index, size: bytes.length, pkg };
    }),
  );
}
