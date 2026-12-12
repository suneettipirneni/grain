import assert from "node:assert/strict";
import test from "node:test";
import { previewMembers } from "./preview-members.ts";
import { previewDocs } from "./preview-docs.ts";

function mockView(language, members, exported = true) {
  const symbols = members.map(([name, kind, text, line], i) => ({
    name,
    id: String(i),
    kind,
    parent: "owner",
    visibility: "public",
    signature: { text },
    source: { start: [line, 1] },
  }));
  return {
    meta: { language, symbols },
    membersOf: id => symbols.filter(s => s.parent === id),
    exportsOf: () => (exported ? [{ export: { path: ["Item"] } }] : []),
    children: () => symbols.map((symbol) => ({ symbol })),
    symbol: (id) => symbols[Number(id)],
  };
}
const render = (row) => (row.named ? row.name : "") + row.tokens.map((t) => t.text).join("");
const preview = (view, kind, offset) =>
  previewMembers(view, { kind, id: "owner" }, undefined, (ref) => "/" + ref.target, offset);

test("preview preserves enum order, values and links, excluding hidden entries", async () => {
  const view = mockView("typescript", [
    ["Later", "enum-member", "Later = 1", 2],
    ["First", "enum-member", "First = 0", 1],
    ["Internal", "enum-member", "Internal = 2", 3],
  ]);
  view.meta.symbols[2].hidden = true;
  const { members } = await preview(view, "enum");
  assert.deepEqual(members.map(render), ["First = 0", "Later = 1"]);
  assert.equal(members[0].href, "/1");
  assert.ok(members[0].tokens.some((t) => t.color));
});

test("private module classes retain typed fields and Rust structs omit impls", async () => {
  const cls = mockView("python", [["url", "property", "url: UriType", 2]], false);
  assert.deepEqual((await preview(cls, "class")).members.map(render), ["url: UriType"]);
  const rust = mockView("rust", [
    ["impl", "implementation", "impl Debug for Parts", 3],
    ["uri", "field", "uri: crate::Uri", 2],
  ]);
  assert.deepEqual((await preview(rust, "struct")).members.map(render), ["uri: crate::Uri"]);
});

test("large types fetch successive member pages without losing entries", async () => {
  const view = mockView(
    "typescript",
    Array.from({ length: 65 }, (_, i) => ["p" + i, "property", "p" + i + "?: string;", i]),
  );
  const first = await preview(view, "interface");
  assert.ok(first.members.length < first.memberCount);
  const last = await preview(view, "interface", first.members.length);
  assert.equal(first.members.length + last.members.length, 65);
  assert.equal(render(last.members.at(-1)), "p64?: string;");
});

test("standalone see tags use a concise label and retain the original destination", () => {
  const href = "https://example.org/docs#activity";
  assert.deepEqual(
    previewDocs({ summary: "@see " + href }, () => undefined),
    [{ text: "See " }, { text: "example.org", href }],
  );
});
