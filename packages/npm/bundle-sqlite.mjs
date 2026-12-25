import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Keep the WASM binary next to its URL so bundlers can fingerprint it.
for (const [source, target] of [
  ["dist/sql-wasm.wasm", "sql-wasm.wasm"],
  ["LICENSE", "sql.js-LICENSE"],
  ["AUTHORS", "sql.js-AUTHORS"],
]) {
  copyFileSync(fileURLToPath(import.meta.resolve("sql.js/" + source)), "dist/" + target);
}
