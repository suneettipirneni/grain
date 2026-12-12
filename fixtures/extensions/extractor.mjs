import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";

const request = JSON.parse(readFileSync(0, "utf8"));
assert.equal(request.protocol_version, 1);
assert.equal(request.model_format_version, 1);
assert.equal(realpathSync(request.root), realpathSync(process.cwd()));
assert.equal(process.argv[2], "--literal=$(unchanged)");

const { mode, marker } = request.options;
if (mode === "bad-json") {
  process.stdout.write("this is not JSON");
  process.exit(0);
}
if (mode === "failed") {
  console.error("the example compiler could not start");
  process.exit(23);
}
if (marker) assert.equal(readFileSync(marker, "utf8"), "from the project root");

const packageId = { ecosystem: "go", name: "example.invalid/client", version: "1.0.0" };
const sibling = { ...packageId, name: "example.invalid/sibling" };
const dependency = { ecosystem: "npm", name: "@grain/widget", version: "2.3.4" };
const widget = {
  package: { ecosystem: "npm", name: "widget-dependency" },
  path: ["Widget"],
};
const symbol = {
  id: "go:example.invalid/client@1.0.0#Fetch:function",
  name: "Fetch", kind: "function", path: ["Fetch"], visibility: "public", release: "public",
  signature: {
    text: "func Fetch() Widget",
    result_type: { text: "Widget", references: [{ spelling: "Widget", span: [0, 6], reference: widget }] },
  },
  documentation: { markdown: "Fetch a widget.", summary: "Fetch a widget." },
};
const model = {
  format_version: mode === "bad-model" ? 2 : 1,
  packages: [
    { id: packageId, language: "go", symbols: [symbol], exports: [{ path: symbol.path, target: { target: symbol.id } }] },
    { id: sibling, language: "go", symbols: [], exports: [] },
  ],
};
const graph = { dependencies: [{ from: packageId, alias: "widget-dependency", to: dependency }] };
process.stdout.write(JSON.stringify({ protocol_version: mode === "bad-protocol" ? 2 : 1, model, graph }));
