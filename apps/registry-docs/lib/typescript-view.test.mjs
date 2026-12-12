import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { typescriptSignature } from "@graindocs/model/typescript";

function expression(text, names = {}) {
  const references = [];
  for (const m of text.matchAll(/\b[A-Za-z]+\b/g)) {
    if (!Object.hasOwn(names, m[0])) continue;
    const start = Buffer.byteLength(text.slice(0, m.index));
    references.push({
      spelling: m[0],
      span: [start, start + m[0].length],
      reference: { target: names[m[0]] },
    });
  }
  return { text, references };
}
function declaration(id, text, names, kind = "type-alias") {
  return { id, name: id, kind, signature: { text, excerpt_references: expression(text, names).references } };
}
async function transform(s, mode, symbols = {}, members = []) {
  const result = await typescriptSignature(
    ts,
    s,
    mode,
    async (r) => symbols[r.target],
    async () => members,
  );
  for (const r of result.references) {
    assert.equal(
      Buffer.from(result.text)
        .subarray(...r.span)
        .toString(),
      r.spelling,
    );
  }
  return result;
}

test("substitutes generic arguments by binding, retains UTF-8 links and groups arrays", async () => {
  const wrapped = declaration("Box", "type Box<T> = T[];");
  wrapped.signature.generics = [{ binding: "T", name: "T" }];
  wrapped.signature.declared_type = expression("T[]", { T: "T" });
  const method = declaration("send", "send(café: Box<ID | null>): void;", { Box: "Box", ID: "id" }, "method");
  const expanded = await transform(method, "expand", { Box: wrapped });
  assert.equal(expanded.text, "send(café: (ID | null)[]): void;");
  assert.equal(expanded.references[0].reference.target, "id");
  assert.equal(method.signature.text, "send(café: Box<ID | null>): void;");
});

test("simplifies redundant types and flattens disjoint intersections without erasing conflicts", async () => {
  const sig = declaration("User", "type User = { a: number | never | number } & { b: string };");
  assert.equal((await transform(sig, "simplify")).text, "type User = { a: number; b: string };");
  const conflict = declaration("Both", "type Both = { a: number } & { a: string };");
  assert.equal((await transform(conflict, "simplify")).text, conflict.signature.text);
});

test("structural expansion stops at recursive references, utilities preserve optional and readonly", async () => {
  const node = declaration("Node", "interface Node", {}, "interface");
  const fields = [
    declaration("child", "child?: Node;", { Node: "Node" }, "property"),
    declaration("id", "readonly id: number;", {}, "property"),
  ];
  const expanded = await transform(node, "expand", { Node: node }, fields);
  assert.equal(expanded.text, "type Node = { child?: Node; readonly id: number };");
  assert.equal(expanded.references[0].reference.target, "Node");
  const selected = declaration("Key", "type Key = Pick<Node, 'id'>;", { Node: "Node" });
  assert.equal(
    (await transform(selected, "simplify", { Node: node }, fields)).text,
    "type Key = { readonly id: number };",
  );
});

test("handles aliases in pinned dependencies without running the documented code", async () => {
  const sig = declaration("get", "get(): Promise<Result>;", { Result: "result" }, "method");
  const result = declaration("result", "type Result = Record<string, number>;");
  result.signature.declared_type = expression("Record<string, number>");
  assert.equal(
    (await transform(sig, "expand", { result })).text,
    "get(): Promise<{ [key: string]: number }>;",
  );
  assert.equal((await transform(sig, "expand")).text, sig.signature.text);
});

test("a level opens one alias at a time and substitutes generics at the boundary", async () => {
  const dispatch = declaration("Dispatch", "type Dispatch<T> = (value: T) => void;");
  dispatch.signature.generics = [{ name: "T", binding: "t" }];
  dispatch.signature.declared_type = expression("(value: T) => void", { T: "t" });
  const action = declaration("Action", "type Action = number | string;");
  action.signature.declared_type = expression("number | string");
  const fn = declaration(
    "get",
    "function get(): Dispatch<Action>;",
    { Dispatch: "Dispatch", Action: "Action" },
    "function",
  );
  const reader = async (ref) => ({ Dispatch: dispatch, Action: action })[ref.target];
  const first = await typescriptSignature(ts, fn, "expand", reader, async () => [], 1);
  assert.equal(first.text, "function get(): (value: Action) => void;");
  assert.equal(first.canExpand, true);
  assert.equal(first.references[0].reference.target, "Action");
  const second = await typescriptSignature(ts, fn, "expand", reader, async () => [], 2);
  assert.equal(second.text, "function get(): (value: number | string) => void;");
  assert.equal(second.canExpand, false);
  await assert.rejects(
    typescriptSignature(ts, fn, "expand", reader, async () => [], 7),
    RangeError,
  );
});

test("expansion follows one link per step and stops at the depth limit", async () => {
  const chain = ["A", "B", "C", "D", "E", "F", "G"];
  const aliases = new Map();
  for (const [index, name] of chain.entries()) {
    const target = chain[index + 1] ?? "string";
    const alias = declaration(name, `type ${name} = ${target};`);
    alias.signature.declared_type = expression(target, { [target]: target });
    aliases.set(name, alias);
  }
  const fn = declaration("get", "function get(): A;", { A: "A" }, "function");
  for (let depth = 1; depth <= 6; depth++) {
    const view = await typescriptSignature(
      ts,
      fn,
      "expand",
      async (ref) => aliases.get(ref.target),
      async () => [],
      depth,
    );
    assert.equal(view.text, `function get(): ${chain[depth]};`);
    assert.equal(view.references[0].reference.target, chain[depth]);
    assert.equal(view.canExpand, depth < 6);
  }
});
