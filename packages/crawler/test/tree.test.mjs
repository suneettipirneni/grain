import test from "node:test";
import assert from "node:assert/strict";
import { symbolTree, baseClass, canOverride, methodKey } from "@graindoc/crawler";

test("override detection uses the base class, visibility and method scope", () => {
  const edge = (kind, target) => ({
    kind,
    type: {
      references: [
        { span: [5, 6], reference: { target: "Argument" } },
        { span: [0, 4], reference: { target } },
      ],
    },
  });
  const signature = { heritage: [edge("implements", "Interface"), edge("extends", "Base")] };
  assert.equal(baseClass({ kind: "class", signature }), "Base");
  assert.equal(baseClass({ kind: "interface", signature }), undefined);
  assert.equal(canOverride({ kind: "method", visibility: "private" }), false);
  assert.equal(canOverride({ kind: "property" }), false);
  const key = (text) => methodKey({ name: "get", signature: { text } });
  assert.notEqual(key("public static get()"), key("public get()"));
});
test("baseClasses walks nearest first and stops before cycles or missing parents", () => {
  const make = (id, target) => ({
    id,
    kind: "class",
    signature: {
      heritage: [{ kind: "extends", type: { references: [{ span: [0, 1], reference: { target } }] } }],
    },
  });
  const nodes = { child: make("child", "base"), base: make("base", "root"), root: make("root", "child") };
  const chain = () =>
    Array.from(
      symbolTree({ symbol: (id) => nodes[id] })
        .get("child")
        .bases((node) => nodes[node.summary.id]),
      (item) => item.summary.id,
    );
  assert.deepEqual(chain(), ["base", "root"]);
  delete nodes.root;
  assert.deepEqual(chain(), ["base"]);
});

test("parent, children and preorder traversal are lazy for fragments and full models", async () => {
  const symbols = [
    { id: "a" },
    { id: "b", parent: "a" },
    { id: "c", parent: "a" },
    { id: "d", parent: "b" },
  ];
  const symbol = (id) => symbols.find((item) => item.id === id);
  let loads = 0;
  const full = { packages: () => [{ symbols }], symbol };
  const fragments = {
    meta: { symbols },
    summary: symbol,
    membersOf: (id) => symbols.filter((item) => item.parent === id),
    symbol: async (id) => {
      loads++;
      return symbol(id);
    },
  };
  for (const reader of [full, fragments]) {
    const tree = symbolTree(reader);
    const ids = (nodes) => Array.from(nodes, (n) => n.summary.id);
    assert.deepEqual(ids(tree.roots), ["a"]);
    assert.deepEqual(ids(tree.get("a").children), ["b", "c"]);
    assert.deepEqual(ids(tree.get("a").walk()), ["a", "b", "d", "c"]);
    assert.deepEqual(ids(tree.get("d").ancestors()), ["b", "a"]);
    assert.equal(tree.get("d").parent.summary.id, "b");
    assert.equal(tree.get("unknown"), undefined);
    assert.equal(loads, 0);
    const b = tree.get("b");
    assert.equal(reader === full ? b.declaration : await reader.symbol(b.id), symbols[1]);
  }
  assert.equal(loads, 1);
  symbols[0].parent = "d";
  assert.equal([...symbolTree(fragments).get("a").walk()].length, 4);
  assert.equal([...symbolTree(fragments).get("a").ancestors()].length, 2);
});
