import assert from "node:assert/strict";
import { parseApiModel } from "@graindocs/model";
import { symbol, target } from "./environment.mjs";

const id = (name, version = "1.0.0") => ({ ecosystem: "npm", name, version });
const doc = text => ({ markdown: text, summary: text });
const declaration = (owner, name, path = [name]) => {
  const kind = path.length ? "interface" : "module";
  return {
    id: `npm:${owner.name}@${owner.version}#${path.join("/")}:${kind}`,
    name, kind, path, visibility: "public", release: "public",
    signature: { text: name }, documentation: doc(name),
  };
};
const local = (item, path = item.path) => ({ path, target: { target: item.id } });
const selector = (owner, path) => ({ package: owner, path, absolute: true });
const pkg = (id, symbols, exports = symbols.map(item => local(item))) => (
  { id, language: "typescript", symbols, exports }
);

export const checks = {
  "dependency-relinking": env => {
    const client = id("client");
    const old = id("sdk");
    const current = id("sdk", "2.0.0");
    const oldType = declaration(old, "Widget");
    const newType = declaration(current, "Widget");
    const removedType = declaration(old, "Removed");
    oldType.documentation = doc("Old docs.");
    newType.documentation = doc("New docs.");
    const reference = selector({ name: "sdk" }, ["Widget"]);
    const pinned = selector(old, ["Widget"]);
    const entry = declaration(client, "Facade");
    entry.documentation = {
      ...doc("Authored fallback."),
      inherit: reference,
      links: [{ label: "Current", reference }, { label: "Original", reference: pinned }],
    };
    entry.signature.result_type = {
      text: "Widget",
      references: [{ spelling: "Widget", span: [0, 6], reference }],
    };
    const consumer = pkg(client, [entry], [
      local(entry),
      { path: ["Alias"], target: reference },
      { path: ["All"], target: selector({ name: "sdk" }, []), glob: true },
    ]);
    const versions = [pkg(old, [declaration(old, "sdk", []), oldType, removedType]),
      pkg(current, [declaration(current, "sdk", []), newType])];
    env.write("relink-input.json", { format_version: 1, packages: [consumer, ...versions] });
    for (const [file, to] of [["graph-old", old], ["graph-new", current]]) {
      env.write(`${file}.json`, { dependencies: [{ from: client, alias: "sdk", to }] });
    }
    const apply = (input, output, args = []) => {
      env.run(["link", env.path(input), ...args, "-o", env.path(output)]);
      return parseApiModel(env.read(output));
    };
    const first = apply("relink-input.json", "relink-first.json", ["--graph", env.path("graph-old.json")]);
    assert.equal(symbol(first.packages[0], "Facade").documentation.summary, "Old docs.");
    assert.equal(target(first.packages[0], "All.Removed"), removedType.id);
    const second = apply("relink-first.json", "relink-second.json", ["--graph", env.path("graph-new.json")]);
    const linked = second.packages[0];
    const facade = symbol(linked, "Facade");
    assert.equal(target(linked, "Alias"), newType.id);
    assert.equal(target(linked, "All.Widget"), newType.id);
    assert.equal(target(linked, "All.Removed"), undefined);
    assert.equal(facade.signature.result_type.references[0].reference.target, newType.id);
    assert.equal(facade.documentation.summary, "New docs.");
    assert.equal(facade.documentation.inherit.target, newType.id);
    assert.deepEqual(facade.documentation.authored.links.map(link => link.reference.target), [newType.id, oldType.id]);

    env.write("relink-portable.json", { format_version: 1, packages: [linked] });
    const reopened = apply("relink-portable.json", "relink-reopened.json");
    assert.equal(symbol(reopened.packages[0], "Facade").documentation.summary, "New docs.");
    assert.equal(target(reopened.packages[0], "Alias"), newType.id);

    const removed = apply("relink-second.json", "relink-removed.json", ["--scope", "npm:client@1.0.0=npm:empty-project@1.0.0"]);
    const fallback = symbol(removed.packages[0], "Facade");
    assert.equal(fallback.documentation.summary, "Authored fallback.");
    assert.equal(fallback.documentation.links[0].reference.target, undefined);
    assert.equal(fallback.documentation.links[1].reference.target, oldType.id);
    assert.equal(target(removed.packages[0], "Alias"), undefined);
  },
  "transitive-wildcard-exports": env => {
    const a = id("a");
    const b = id("b");
    const c = id("c");
    const aRoot = declaration(a, "a", []);
    const bRoot = declaration(b, "b", []);
    const cRoot = declaration(c, "c", []);
    const widget = declaration(c, "Widget");
    const shadow = declaration(c, "Shadow");
    const explicit = declaration(a, "Shadow");
    const rule = (owner, path = [], type_only = false) => (
      { path, glob: true, target: selector(owner, []), type_only }
    );
    const packages = [
      pkg(a, [aRoot, explicit], [local(aRoot), local(explicit), rule(b)]),
      pkg(b, [bRoot], [local(bRoot), rule(c, [], true)]),
      pkg(c, [cRoot, widget, shadow], [local(cRoot), local(widget), local(shadow), rule(a, ["cycle"])]),
      pkg(id("named"), [], [{ path: ["Alias"], target: selector(a, ["Widget"]) }]),
    ];
    env.write("star-input.json", { format_version: 1, packages });
    env.run(["link", env.path("star-input.json"), "-o", env.path("star-linked.json")]);
    const model = parseApiModel(env.read("star-linked.json"));
    assert.equal(target(model.packages[0], "Shadow"), explicit.id);
    assert.equal(target(model.packages[0], "Widget"), widget.id);
    assert.equal(target(model.packages[3], "Alias"), widget.id);
    const route = model.packages[0].exports.find(entry => entry.path.join(".") === "Widget");
    assert.equal(route.generated, true);
    assert.equal(route.type_only, true);
    assert.ok(model.packages.every(pkg => pkg.exports.every(entry => entry.path.length <= 2)));
    env.run(["link", env.path("star-linked.json"), "-o", env.path("star-repeated.json")]);
    assert.equal(env.read("star-linked.json"), env.read("star-repeated.json"));
  },
  "contextual-trim-reachability": env => {
    const owner = id("trim");
    const entry = declaration(owner, "Entry");
    const first = declaration(owner, "First");
    const second = declaration(owner, "Second");
    const remote = declaration(id("other-package"), "Remote");
    const internal = declaration(owner, "Internal");
    internal.release = "internal";
    const type = item => ({ text: item.name, references: [{ spelling: item.name, reference: { target: item.id } }] });
    entry.signature.result_type = type(first);
    first.signature.declared_type = type(second);
    second.signature.heritage = [
      { kind: "extends", type: type(remote) },
      { kind: "extends", type: type(internal) },
    ];
    env.write("reach-input.json", {
      format_version: 1, packages: [pkg(owner, [entry, first, second, internal], [local(entry)])],
    });
    env.run(["trim", env.path("reach-input.json"), "--include-referenced", "-o", env.path("reach-trimmed.json")]);
    const [output] = env.json("reach-trimmed.json").packages;
    assert.equal(symbol(output, "Entry").signature.result_type.references[0].reference.target, first.id);
    assert.equal(symbol(output, "First").signature.declared_type.references[0].reference.target, second.id);
    const [external, filtered] = symbol(output, "Second").signature.heritage;
    assert.equal(external.type.references[0].reference.target, remote.id);
    assert.equal(filtered.type.references[0].reference.target, undefined);
    assert.equal(symbol(output, "Internal"), undefined);
  },
};
