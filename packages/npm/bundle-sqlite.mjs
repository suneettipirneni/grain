import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.resolve("sql.js"));

// Keep the WASM binary next to its URL so bundlers can fingerprint it.
for (const [source, target] of [
  ["dist/sql-wasm-browser.wasm", "sql-wasm.wasm"],
  ["LICENSE", "sql.js-LICENSE"],
  ["AUTHORS", "sql.js-AUTHORS"],
]) {
  copyFileSync(fileURLToPath(new URL(source, root)), "dist/" + target);
}
