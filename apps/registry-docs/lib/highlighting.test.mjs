import assert from "node:assert/strict";
import test from "node:test";
import { codeText, highlightedParts } from "./highlighting.ts";

test("retains source and qualified reference boundaries across syntax tokens", async () => {
  const linked = "helpers.Café";
  const regions = [
    { text: "export type Menu = ", targets: [] },
    { text: linked, targets: [{ reference: { target: "test" } }] },
    { text: ";\r\nconst count = 2;\n", targets: [] },
  ];
  const source = regions.map((region) => region.text).join("");
  const parts = await highlightedParts(source, "ts", regions);
  const display = (part) => part.tokens.map((token) => token.text).join("");
  assert.equal(parts.map(display).join(""), source);
  assert.equal(display(parts[1]), linked);
  assert.deepEqual(parts[1].targets, regions[1].targets);
  assert.match(parts[0].tokens[0].color, /^light-dark\(#[\da-f]+,\s*#[\da-f]+\)$/i);
});

test("highlights code blocks that store their source in child text nodes", async () => {
  const program = "const example = true;\n";
  const source = codeText({ kind: "code-block", children: [{ kind: "text", text: program }] });
  assert.equal(source, program);
  const [part] = await highlightedParts(source, "ts");
  assert.ok(part.tokens.some((token) => token.color));
});

test("long signatures preserve source lines, punctuation and type links", async () => {
  const linked = { text: "Options", targets: [{ reference: { path: ["Options"] } }] };
  const parts = [
    { text: "function configure(initial: ", targets: [] },
    linked,
    { text: ", fn: (a: A, b: B) => Pick<T, 'a,b'>): void;", targets: [] },
  ];
  const source = parts.map((p) => p.text).join("");
  const result = await highlightedParts(source, "ts", parts);
  assert.deepEqual(result[1].targets, linked.targets);
  assert.equal(
    result
      .flatMap((part) => part.tokens)
      .map((token) => token.text)
      .join(""),
    source,
  );
});

test("the zero-argument useState overload stays on one line", async () => {
  const source =
    "function useState<S = undefined>(): [S | undefined, Dispatch<SetStateAction<S | undefined>>];";
  const [part] = await highlightedParts(source, "ts");
  assert.equal(part.tokens.map((token) => token.text).join(""), source);
});

test("highlights Python and Rust declarations using the model language", async () => {
  for (const [language, source] of [
    ["rust", "pub trait Serialize {}"],
    ["python", "def get(url: str) -> Response:"],
  ]) {
    const [part] = await highlightedParts(source, language);
    assert.equal(part.tokens.map((t) => t.text).join(""), source);
    assert.ok(new Set(part.tokens.map((t) => t.color)).size > 1);
  }
});

test("example consumers get the same source as the renderer for both fragment encodings", async () => {
  const { documentationExamples } = await import("@graindocs/model");
  const blocks = [
    { kind: "code-block", attributes: { language: "rust" }, text: "run();\n" },
    { kind: "code-block", attributes: { language: "python" }, children: [
      { kind: "text", text: ">>> print(1)\n" }, { kind: "text", text: "1\n" },
    ] },
  ];
  const docs = { content: [blocks[0], { kind: "section", children: [blocks[1]] }] };
  assert.deepEqual(documentationExamples(docs), blocks.map(block => ({
    language: block.attributes.language, code: codeText(block),
  })));
  assert.deepEqual(documentationExamples({}), []);
});
