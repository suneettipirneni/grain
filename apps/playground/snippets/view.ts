// Run inside a browser worker with linked declarations
// selected from the local database.
import { typeView } from "@graindoc/wasm";

const expanded = await typeView(model, declaration.id, {
  mode: "expand",
  depth: 2,
});

console.log(expanded.text);
