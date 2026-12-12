import assert from "node:assert/strict";
import test from "node:test";
import { signatureDocs } from "./signature-docs.ts";

test("places matching parameter and result prose in tables and retains unmatched sections", () => {
  const paragraph = (text) => ({ kind: "paragraph", text });
  const section = (role, name, text) => ({
    kind: "section",
    attributes: { role, name },
    children: [paragraph(text)],
  });
  const summary = paragraph("Overwrites global commands.");
  const options = section("param", "options", "The options for overwriting commands.");
  const body = section("param", "body", "The data for overwriting commands.");
  const returns = section("returns", undefined, "The updated commands.");
  const documentation = { markdown: "Original text", content: [summary, body, options, returns] };
  const view = signatureDocs(documentation, {
    parameters: [{ name: "body" }, { name: "{ signal }" }],
    result_type: { text: "Promise<Result>" },
  });
  assert.deepEqual(view.documentation.content, [summary]);
  assert.deepEqual(view.parameters.get("body"), body.children);
  assert.deepEqual(view.parameters.get("{ signal }"), []);
  assert.deepEqual(view.returns, returns.children);
  assert.deepEqual(view.details, [options]);
  assert.equal(documentation.content.length, 4);
});

test("groups named and tagged examples without duplicating labels or changing block order", () => {
  const prose = { kind: "paragraph", text: "Create a widget." };
  const blocks = ["a()", "b()"].map(text => ({ kind: "code-block", text }));
  const docs = {
    markdown: "Examples",
    content: [
      prose,
      { kind: "section", attributes: { role: "example" }, children: [blocks[0]] },
      { kind: "section", attributes: { role: "examples", name: "Examples" }, children: [blocks[1]] },
    ],
  };
  const view = signatureDocs(docs, {});
  assert.deepEqual(view.documentation.content, [prose]);
  assert.deepEqual(view.details, [{ kind: "section", attributes: { role: "examples" }, children: blocks }]);
});

test("places documented results without an annotation in the Returns panel", () => {
  const values = [
    { kind: "paragraph", children: [{ kind: "code", text: "indices" }] },
    { kind: "paragraph", text: "Indices of the largest values." },
    { kind: "paragraph", children: [{ kind: "code", text: "counts" }] },
    { kind: "paragraph", text: "Number of occurrences." },
  ];
  const docs = {
    markdown: "Original docstring",
    content: [{ kind: "section", attributes: { role: "returns" }, children: values }],
  };
  const view = signatureDocs(docs, { parameters: [] });
  assert.deepEqual(view.returns, values);
  assert.deepEqual(view.documentation.content, []);
  assert.equal(view.documentation.markdown, "");
});
