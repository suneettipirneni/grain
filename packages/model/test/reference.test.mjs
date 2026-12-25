import assert from "node:assert/strict";
import test from "node:test";
import { Reference } from "@graindoc/model/reference";

function roundTrip(ref) {
  const text = String(ref);
  assert.equal(Reference.canParse(text), true);
  assert.equal(JSON.parse(JSON.stringify(ref)), text);
  assert.deepEqual(Reference.parse(text).toReference(), ref.toReference());
}

test("parse a scoped package and safely navigate relative to a selected method", () => {
  const ref = new Reference("npm:@discordjs/rest@2.6.3#REST.(get:2)");
  assert.deepEqual(ref.toReference(), {
    package: { ecosystem: "npm", name: "@discordjs/rest", version: "2.6.3" },
    absolute: true, path: ["REST", "get"], overload: 2,
  });
  assert.equal(String(ref.parent), "npm:@discordjs/rest@2.6.3#REST");
  assert.equal(String(ref.parent.parent), "npm:@discordjs/rest@2.6.3#");
  assert.equal(ref.parent.parent.parent, null);
  assert.equal(ref.child("body").overload, undefined);
  assert.equal(String(new Reference("(put:method)", ref.parent)), "npm:@discordjs/rest@2.6.3#REST.(put:method)");
  assert.equal(String(new Reference("::Other", ref)), "npm:@discordjs/rest@2.6.3#Other");
  assert.equal(String(new Reference("cargo:demo#Type", ref)), "cargo:demo#Type");
  assert.equal(Reference.parse("bad..name", ref), null);
  assert.equal(Reference.canParse("name", "bad."), false);
  roundTrip(ref);
});

test("keep local, package, dependency and absolute references distinct", () => {
  assert.equal(new Reference("name").parent, null);
  assert.equal(String(new Reference("on", "Client")), "Client.on");
  assert.deepEqual(new Reference("Client.login()").toReference(), { path: ["Client", "login"] });
  assert.deepEqual(new Reference("Client#login").package, { name: "Client" });
  assert.deepEqual(new Reference("discord.js@14.28.1#Client.on").package, { name: "discord.js", version: "14.28.1" });
  assert.deepEqual(new Reference("crate::net::Client").toReference(), { absolute: true, path: ["net", "Client"] });
  assert.equal(new Reference("struct@Client").kind, "struct");
  assert.equal(new Reference("(Mode:enum)").child("A").kind, undefined);
  assert.equal(String(new Reference("uv:project")), "pypi:project#");
  assert.equal(String(new Reference("pnpm:pkg@latest#")), "npm:pkg@latest#");
  for (const text of ["custom:demo@1#export=.alias", "cargo:demo#mod::Type::new", "::Type", "foo::bar",
    "npm:@scope/project", "@scope/project#Foo", 'A.("literal.dot":method)', " (make:1) ", "fn@read"]) {
    roundTrip(new Reference(text));
  }
});

test("bare package coordinates cannot silently become a local path", () => {
  for (const input of ["mitt@3.0.1", "pkg@latest", "discord.js@14.26.0", "@discordjs/rest@2.6.3", "type@1.0"]) {
    assert.equal(Reference.parse(input), null);
    assert.equal(Reference.parse("Foo", input), null);
    assert.equal(String(new Reference("Foo", input + "#")), input + "#Foo");
  }
  assert.equal(String(new Reference("Foo", "npm:mitt@3.0.1")), "npm:mitt@3.0.1#Foo");
  assert.equal(String(new Reference("fn@read")), "(read:fn)");
  assert.equal(new Reference("(read:custom-kind)").kind, "custom-kind");
});

test("child appends a single literal segment even if the name resembles syntax", () => {
  for (const start of ["Client", "cargo:demo#crate", "npm:discord.js#"]) {
    const base = new Reference(start);
    for (const name of ["0", "001", "a.b", "a/b", "a::b", "[Symbol.asyncDispose]", "x #y", "#id",
      "a|b", '"', "\\", "a\\b", "λ", "🌾", "a@b", "(get:2)", "name()", "export=", "%2F", ".", "..", "crate"]) {
      const child = base.child(name);
      assert.deepEqual(child.path, [...base.path, name]);
      assert.deepEqual(child.parent, base);
      roundTrip(child);
    }
  }
});

test("portable copies retain omitted versus explicit conditions and never mutate the selector", () => {
  const ref = new Reference("npm:discord-api-types@0.38.63#APIUser");
  assert.equal(ref.toReference().entry_point, undefined);
  for (const point of [{ path: "./v10" }, { path: "./v10", conditions: [] }, { path: ".", conditions: ["import"] }]) {
    const copy = ref.toReference(point);
    assert.deepEqual(copy.entry_point, point);
    copy.entry_point.conditions?.push("extra");
    copy.package.name = "changed";
    copy.path.push("other");
    assert.deepEqual(ref.toReference(point).entry_point, point);
    assert.equal(String(ref), "npm:discord-api-types@0.38.63#APIUser");
  }
  assert.throws(() => ref.toReference("./v10"), TypeError);
  assert.throws(() => ref.toReference({ path: ".", conditions: "import" }), TypeError);
  assert.throws(() => ref.toReference({ path: ".", conditions: Array(1) }), TypeError);
  assert.throws(() => ref.path.push("extra"), TypeError);
  assert.throws(() => ref.package.name = "other", TypeError);
});

test("untrusted syntax fails consistently without falling back to a different path", () => {
  for (const input of [null, {}, 42, "", " ", ".", "A..B", ".B", "A.", "A::", "A::B.C", "A.B::C", "#member", "pkg#A#B",
    "a b", '"a', '""', '"x"tail', '"\\q"', '"\\u000a"', '"\\udfff"', "A\nB", "npm:", "npm:@scope#",
    "pkg@#A", "npm:pkg@1#A/B:method", "npm:pkg@1#A:class", "https://example.org/", "javascript:alert(1)",
    "javascript:foo#bar", "(x:0)", "(x:-1)", "(x:4294967296)", "(a:1)tail", "(a:class).b", "(a:)", "a(b)"]) {
    assert.equal(Reference.parse(input), null, String(input));
    assert.equal(Reference.canParse(input), false);
    assert.throws(() => new Reference(input), TypeError);
  }
  const root = new Reference("a");
  for (const name of ["", "\n", "\ud800", null, 123]) assert.throws(() => root.child(name), TypeError);
});
