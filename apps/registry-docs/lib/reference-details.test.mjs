import assert from "node:assert/strict";
import test from "node:test";
import { returnType } from "./return-type.ts";
import { packageLinks } from "./links.ts";
import { crateImplementations } from "./implementations.ts";

test("return type links preserve UTF-8 offsets, nested imports and the declaration provider's dependencies", () => {
  const id = { ecosystem: "npm", name: "widget", version: "2.1.0" };
  const provider = { ...id, name: "@types/widget", version: "2.0.9" };
  const to = { ...id, name: "protocol", version: "3.1.4" };
  const { hrefFor } = packageLinks({
    id,
    view: { meta: { extensions: { registry: { declarations: provider } } } },
    graph: { dependencies: [{ from: provider, alias: "wire", to }] },
  });
  const reference = {
    package: { name: "wire" },
    entry_point: { path: "./v3" },
    path: ["Reply"],
  };
  const result = 'Promise<"✨" | Reply>';
  const text = "function café(p: Reply): " + result + ";";
  const offset = Buffer.byteLength(text.slice(0, text.lastIndexOf("Reply")));
  const ref = { reference, spelling: "Reply", span: [offset, offset + 5] };
  const type = returnType({ text, result, excerpt_references: [ref] });
  const start = Buffer.byteLength('Promise<"✨" | ');
  assert.deepEqual(type.references[0].span, [start, start + 5]);
  assert.equal(
    hrefFor(type.references[0].reference),
    "/npm/protocol/3.1.4?entry=.%2Fv3&symbol=Reply",
  );
  assert.deepEqual(
    returnType({ text, result_type: type, excerpt_references: [ref] }),
    type,
  );
  assert.equal(
    returnType({
      text: "fn read(p: Reply)",
      result: "Reply",
      excerpt_references: [{ ...ref, span: [11, 16] }],
    }).references,
    undefined,
  );
  assert.equal(
    returnType({
      text: "type R = Reply;",
      result: "Reply",
      declared_type: { text: "Reply" },
    }),
    undefined,
  );
});

test("crate implementation listings use public summaries only and put direct impls first", () => {
  const view = {
    meta: { language: "rust" },
    summary: (id) => ({
      id,
      kind: "implementation",
      name: "impl " + id + " for Test",
    }),
    exportsOf: (id) => (id === "Private" ? [] : [{}]),
  };
  const rows = crateImplementations(
    {
      extensions: {
        rust: {
          implementations: [
            { kind: "auto", target: "Send", label: "Send" },
            { kind: "direct", target: "Read", label: "Read" },
            { kind: "direct", target: "Read", label: "Read" },
            { kind: "direct", target: "Private", label: "Private" },
          ],
        },
      },
    },
    { view, hrefFor: ({ target }) => "/" + target },
  );
  assert.deepEqual(
    rows.map((row) => row.href),
    ["/Read", "/Send"],
  );
});
