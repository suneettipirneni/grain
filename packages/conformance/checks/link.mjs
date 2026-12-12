import assert from "node:assert/strict";
import { readdirSync, writeFileSync } from "node:fs";
import { createSymbolLinkResolver, parseApiModel } from "@graindocs/model";
import { createDiscordDocsClient } from "../../../examples/discordjs/site-client.mjs";
import { symbol, target } from "./environment.mjs";

export const checks = {
  "cargo-resolution": env => {
    assert.deepEqual(env.resolve("cargo").dependencies, [{
      from: { ecosystem: "cargo", name: "grain-fixture", version: "1.2.3" },
      alias: "renamed",
      to: { ecosystem: "cargo", name: "fixture-dependency", version: "3.2.1" },
    }]);
  },
  "npm-resolution": env => lockedWidget(env, "npm"),
  "pnpm-resolution": env => lockedWidget(env, "pnpm"),
  "uv-resolution": env => {
    assert.deepEqual(env.resolve("uv").dependencies, [{
      from: { ecosystem: "pypi", name: "grain-python-client", version: "1.0.0" },
      alias: "grain-widget",
      to: { ecosystem: "pypi", name: "grain-widget", version: "2.3.4" },
    }]);
  },
  "release-compatibility": env => {
    const pkg = env.rust();
    assert.ok(pkg.diagnostics.some(item => item.code === "grain-link-incompatible-release" && /leaks_preview.*Preview/.test(item.message)));
  },
  "local-doc-links": env => {
    const pkg = env.rust();
    assert.equal(symbol(pkg, "make").documentation.links.find(link => link.label === "Public").reference.target, target(pkg, "Public"));
  },
  "configured-symbol-links": async env => {
    env.write("links.package.json", { name: "link-rules", version: "1.0.0" });
    writeFileSync(env.path("links.d.ts"), `
      export interface Result { value: string }
      /** See {@link Result}. */
      export declare function parse(entrée: Result, string: string, sample: "string"): Result | string;
    `);
    const resultId = "npm:link-rules@1.0.0#Result:interface";
    const resultUrl = "/guide/results";
    const stringUrl = "https://developer.mozilla.org/en-US/docs/Glossary/String";
    const rules = [
      { target: resultId, url: resultUrl },
      { path: ["Result"], url: "/fallback" },
      { language: "typescript", kind: "builtin", path: ["string"], url: stringUrl },
      { package: { ecosystem: "cargo", name: "grain-fixture" }, path: ["u32"], url: "#unsigned" },
    ];
    env.rust();
    const config = {
      input: { language: "typescript", manifest: "links.package.json", entry: "links.d.ts", typescript: env.compiler() },
      models: ["rust.json"],
      symbol_links: rules,
      outputs: { model: { path: "link-rules.json" }, fragments: { path: "link-fragments" }, markdown: { path: "link-markdown" } },
    };
    env.write("links.grain.json", config);
    env.run(["run", "--config", env.path("links.grain.json")]);
    const [rust, typescript] = parseApiModel(env.json("link-rules.json")).packages;
    const { signature, documentation } = symbol(typescript, "parse");
    const excerpt = Buffer.from(signature.text);
    const links = signature.excerpt_references.map(({ span: [start, end], reference }) =>
      [excerpt.subarray(start, end).toString(), reference.target, reference.link_url]);
    assert.deepEqual(links, [
      ["Result", resultId, resultUrl], ["string", undefined, stringUrl],
      ["Result", resultId, resultUrl], ["string", undefined, stringUrl],
    ]);
    assert.deepEqual(signature.result_type.references.map(link => link.reference.link_url), [resultUrl, stringUrl]);
    assert.equal(documentation.links[0].reference.link_url, resultUrl);
    assert.equal(documentation.links[0].reference.target, resultId);
    assert.equal(symbol(rust, "OLD").signature.declared_type.references[0].reference.link_url, "#unsigned");

    const md = readdirSync(env.path("link-markdown")).filter(name => name.endsWith(".md"))
      .map(name => env.read(`link-markdown/${name}`)).join("\n");
    assert.ok(md.includes(`<a href="${stringUrl}">string</a>`));
    assert.ok(md.includes(`<a href="${resultUrl}">Result</a>`));

    const site = createDiscordDocsClient("https://grain.test/", {
      fetch: async url => new Response(env.read(`link-fragments/${url.pathname.slice(1)}`)),
    });
    const page = await site.read("link-rules", "1.0.0.parse.function.api.json");
    assert.deepEqual(page.sourceExcerptLinks.map(link => link.href), [resultUrl, stringUrl, resultUrl, stringUrl]);

    const hrefFor = createSymbolLinkResolver(rules, { language: "typescript", package: typescript.id });
    const [result, string] = signature.result_type.references.map(({ reference }) => reference);
    const { link_url: _, ...unconfigured } = string;
    assert.equal(hrefFor(unconfigured), stringUrl);
    assert.equal(hrefFor(result), resultUrl);
    const packageLink = createSymbolLinkResolver([{ path: ["Result"], package: typescript.id, url: "#result" }]);
    assert.equal(packageLink(result), "#result");
    assert.equal(packageLink({ ...result, target: "npm:other@1.0.0#Result:interface" }), undefined);
    assert.throws(() => createSymbolLinkResolver([{ path: ["Result"], url: "//other.test/x" }]), /symbol link URL/);
    env.write("bad-links.grain.json", { ...config, symbol_links: [{ path: ["Result"], url: "javascript:void(0)" }] });
    assert.match(env.run(["run", "--config", env.path("bad-links.grain.json")], 1).stderr, /symbol link URL/);
  },
  "external-doc-links": env => {
    const [rust, typescript] = env.combined().packages;
    const docs = symbol(rust, "make").documentation;
    assert.equal(docs.links.find(link => link.label === "the JavaScript widget").reference.target, target(typescript, "Widget"));
    assert.equal(docs.links.find(link => link.label === "the JavaScript package").reference.target, target(typescript, ""));
    assert.ok(target(typescript, ""));
  },
  "cross-language-links": env => {
    const [rust, typescript] = env.combined().packages;
    const rustLink = symbol(rust, "make").documentation.links.find(link => link.label === "the JavaScript widget");
    const tsLink = symbol(typescript, "Widget").documentation.links.find(link => link.reference.package?.ecosystem === "cargo");
    assert.equal(rustLink.reference.target, target(typescript, "Widget"));
    assert.equal(tsLink.reference.target, target(rust, "make"));
    assert.deepEqual(symbol(rust, "copied").documentation.links, symbol(rust, "make").documentation.links);
  },
  "foreign-manager-links": env => {
    env.combined();
    env.resolve("pnpm");
    env.resolve("uv");
    const rust = env.json("rust.json");
    const make = symbol(rust.packages[0], "make");
    make.documentation.links.push({
      label: "Python widget",
      reference: { package: { ecosystem: "pypi", name: "Grain_Widget" }, path: ["Widget"], absolute: true },
    });
    env.write("foreign-rust.json", rust);
    // This is a versioned artifact from an independent producer. Grain's
    // linker has no Python parser dependency.
    const pythonId = "pypi:grain-widget@2.3.4#Widget:class";
    env.write("python.json", {
      format_version: 1,
      packages: [{
        id: { ecosystem: "pypi", name: "grain-widget", version: "2.3.4" },
        language: "python",
        symbols: [{ id: pythonId, name: "Widget", kind: "class", path: ["Widget"],
          visibility: "public", release: "public", signature: { text: "class Widget" },
          documentation: { markdown: "Python widget.", summary: "Python widget." } }],
        exports: [{ path: ["Widget"], target: { target: pythonId } }],
      }],
    });
    env.run(["link", env.path("foreign-rust.json"), env.path("typescript.json"), env.path("python.json"),
      "--graph", env.path("pnpm-resolved.json"), "--graph", env.path("uv-resolved.json"),
      "--scope", "cargo:grain-fixture@1.2.3=npm:grain-pnpm-client@1.0.0",
      "--scope", "cargo:grain-fixture@1.2.3=pypi:grain-python-client@1.0.0", "-o", env.path("three-languages.json")]);
    const [linked, typescript] = env.json("three-languages.json").packages;
    assert.equal(env.json("three-languages.json").packages.length, 3);
    const links = symbol(linked, "make").documentation.links;
    assert.equal(links.find(link => link.label === "the JavaScript widget").reference.target, target(typescript, "Widget"));
    assert.equal(links.find(link => link.label === "Python widget").reference.target, pythonId);
  },
  "external-reexports": env => {
    const pkg = env.rust();
    env.run(["extract", "--manifest-path", "fixtures/rust-api/Cargo.toml", "--package", "fixture-dependency", "--offline", "-o", env.path("dependency.json")]);
    env.run(["link", env.path("rust.json"), env.path("dependency.json"), "--graph", env.path("cargo.json"), "-o", env.path("rust-linked.json")]);
    const [dep, linked] = env.json("rust-linked.json").packages;
    assert.equal(target(pkg, "Reexported"), undefined);
    assert.ok(target(dep, "Dependency"));
    assert.equal(target(linked, "Reexported"), target(dep, "Dependency"));
    assert.ok(target(dep, "nested.Globbed"));
    assert.equal(target(linked, "Globbed"), target(dep, "nested.Globbed"));
    assert.equal(symbol(linked, "external").signature.references[0].target, target(dep, "Dependency"));
    assert.equal(symbol(linked, "external").signature.result_type.references[0].reference.target, target(dep, "Dependency"));
  },
  "inherit-doc": env => {
    const [rust, typescript] = env.combined().packages;
    assert.equal(symbol(rust, "copied_twice").documentation.summary, symbol(rust, "make").documentation.summary);
    assert.equal(symbol(rust, "foreign_docs").documentation.summary, symbol(typescript, "Widget").documentation.summary);
    assert.equal(rust.diagnostics.filter(item => item.code === "grain-link-cyclic-inherit-doc").length, 2);
  },
  "resolution-ambiguity": env => {
    env.combined();
    const graph = env.json("npm-resolved.json");
    const [edge] = graph.dependencies;
    graph.dependencies.push({ ...edge, to: { ...edge.to, version: "9.8.7" } });
    env.write("ambiguous.json", graph);
    env.run(["link", env.path("rust.json"), env.path("typescript.json"), "--graph", env.path("ambiguous.json"), "--scope", env.scope, "-o", env.path("ambiguity.json")]);
    const [rust] = env.json("ambiguity.json").packages;
    assert.ok(rust.diagnostics.some(item => item.code === "grain-link-unresolved-link" && item.message.includes("multiple matching versions")));
    assert.equal(symbol(rust, "make").documentation.links.find(link => link.label === "the JavaScript widget").reference.target, undefined);
    assert.equal(symbol(rust, "foreign_docs").documentation.inherit.target, "npm:@grain/widget@2.3.4#Widget:interface");
  },
  "message-policy": env => {
    env.rust();
    env.write("policy.json", { "grain-link-unresolved-link": null, "grain-link-forgotten-export": "error" });
    env.run(["link", env.path("rust.json"), "--diagnostics", env.path("policy.json"), "-o", env.path("policy-output.json")], 1);
    const diagnostics = env.json("policy-output.json").packages[0].diagnostics;
    assert.equal(diagnostics.some(item => item.code === "grain-link-unresolved-link"), false);
    assert.equal(diagnostics.find(item => item.code === "grain-link-forgotten-export")?.severity, "error");
  },
};

function lockedWidget(env, manager) {
  assert.deepEqual(env.resolve(manager).dependencies, [{
    from: { ecosystem: "npm", name: `grain-${manager}-client`, version: "1.0.0" },
    alias: "@grain/widget",
    to: { ecosystem: "npm", name: "@grain/widget", version: "2.3.4" },
  }]);
}
