import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCrawler } from "@graindoc/crawler";
import { target } from "./environment.mjs";

function input(env, fields = {}) {
  return {
    language: "extension",
    command: "node",
    args: [join(env.root, "fixtures/extensions/extractor.mjs"), "--literal=$(unchanged)"],
    ...fields,
  };
}

export const checks = {
  "language-extension-pipeline": env => {
    const widget = env.typescript();
    mkdirSync(env.path("extension-base/project"), { recursive: true });
    writeFileSync(env.path("extension-base/project/marker.txt"), "from the project root");
    env.write("extension-base/base.json", {
      input: input(env, { root: "./project", options: { marker: "marker.txt" } }),
      outputs: { graph: "../extension.graph.json" },
    });
    env.write("extension.json", {
      extends: "./extension-base/base.json",
      models: ["./typescript.json"],
      outputs: {
        model: { path: "./extension.api.json", minimum: "public" },
        reports: [{ path: "./extension.report.md" }],
      },
    });
    env.run(["run", "--config", env.path("extension.json")]);
    const crawler = createCrawler(env.read("extension.api.json"));
    assert.equal([...crawler.packages()].length, 3);
    const go = crawler.package("go:example.invalid/client@1.0.0");
    assert.equal(go.language, "go");
    const [{ symbol }] = crawler.lookup(go.id, ["Fetch"]);
    const [part] = crawler.resolveType(symbol.signature.result_type).parts;
    assert.equal(part.targets[0].symbol.id, target(widget, "Widget"));
    assert.deepEqual(env.json("extension.graph.json").dependencies, [{
      from: go.id, alias: "widget-dependency", to: widget.id,
    }]);
    assert.match(env.read("extension.report.md"), /func Fetch\(\) Widget/);
    env.run(["markdown", env.path("extension.api.json"), "-o", env.path("extension-docs")]);
    const index = env.read("extension-docs/index.md");
    const page = index.match(/example\.invalid\/client@1\.0\.0\]\(([^)]+)\)/)?.[1];
    assert.ok(page);
    assert.match(env.read(`extension-docs/${page}`), /Returns\*\* \[Widget\]\(package-.*#symbol-/);
  },
  "language-extension-errors": env => {
    const output = env.path("broken-extension.api.json");
    writeFileSync(output, "existing artifact");
    for (const [mode, diagnostic] of [
      ["bad-json", /expected one JSON document on stdout/],
      ["bad-protocol", /unsupported Grain extension protocol version 2/],
      ["bad-model", /unsupported Grain model format 2/],
      ["failed", /the example compiler could not start[\s\S]*Grain extension .*failed/],
    ]) {
      env.write("broken-extension.json", {
        input: input(env, { options: { mode } }),
        outputs: { model: { path: output } },
      });
      const result = env.run(["run", "--config", env.path("broken-extension.json")], 1);
      assert.match(result.stderr, diagnostic);
      assert.equal(env.read("broken-extension.api.json"), "existing artifact");
    }
  },
  "documentation-parser-pipeline": env => {
    mkdirSync(env.path("doc-parser/project"), { recursive: true });
    env.write("doc-parser/project/package.json", { name: "doc-parser-example", version: "1.0.0", types: "index.d.ts" });
    writeFileSync(env.path("doc-parser/project/index.d.ts"), `
      export interface Payload { id: string }
      /** Publishes changes.
       * @publishes changed payload Payload
       */
      export declare class Publisher {}
    `);
    copyFileSync(join(env.root, "examples/extensions/doc-parser/events.mjs"), env.path("doc-parser/events.mjs"));
    writeFileSync(env.path("doc-parser/describe.cjs"), `
      module.exports = async ({ model, root, options }) => {
        if (root !== process.cwd()) throw new Error("Expected the configured working directory");
        const publisher = model.packages[0].symbols.find(symbol => symbol.name === "Publisher");
        const [event] = publisher.events;
        if (event.parameters[0].type.references[0].reference.target) throw new Error("Linked too early");
        publisher.documentation.content.push({
          kind: "link", text: options.label, reference: { path: ["Payload"] },
        });
        return model;
      };
    `);
    env.write("doc-parser/base.json", {
      input: { language: "typescript", manifest: "./project/package.json" },
      doc_parsers: [
        { module: "./events.mjs", options: { tag: "publishes" } },
        { module: "./describe.cjs", root: "./project", options: { label: "Event payload" } },
      ],
    });
    env.write("doc-parser.json", {
      extends: "./doc-parser/base.json",
      outputs: { model: { path: "doc-parser.api.json" } },
    });
    env.run(["run", "--config", env.path("doc-parser.json")]);
    const model = env.json("doc-parser.api.json");
    const crawler = createCrawler(model);
    const [pkg] = model.packages;
    const [{ symbol: publisher }] = crawler.lookup(pkg.id, ["Publisher"]);
    const [{ event }] = crawler.events(publisher.id);
    const [payload] = event.parameters;
    assert.equal(event.name, "changed");
    assert.equal(payload.name, "payload");
    const payloadId = target(pkg, "Payload");
    assert.equal(crawler.resolveType(payload.type).parts[0].targets[0].symbol.id, payloadId);
    assert.equal(publisher.documentation.content.at(-1).reference.target, payloadId);
    env.write("doc-parser-model.json", {
      models: ["doc-parser.api.json"],
      doc_parsers: [{ module: "./doc-parser/events.mjs", options: { tag: "publishes" } }],
      outputs: { model: { path: "doc-parser-replayed.api.json" } },
    });
    env.run(["run", "--config", env.path("doc-parser-model.json")]);
    const replay = createCrawler(env.json("doc-parser-replayed.api.json"));
    assert.equal(replay.events(publisher.id).length, 1);
  },
  "documentation-parser-errors": env => {
    env.typescript();
    writeFileSync(env.path("doc-parser-failed.mjs"), "export default ({ model }) => ({ ...model, packages: [{ ...model.packages[0], id: { ...model.packages[0].id, version: '0.0.0' } }] });");
    writeFileSync(env.path("doc-parser-failed.api.json"), "existing artifact");
    env.write("doc-parser-failed.json", {
      models: ["typescript.json"],
      doc_parsers: [{ module: "./doc-parser-failed.mjs" }],
      outputs: { model: { path: "doc-parser-failed.api.json" } },
    });
    const result = env.run(["run", "--config", env.path("doc-parser-failed.json")], 1);
    assert.match(result.stderr, /documentation parser .*must preserve the input package identities/);
    assert.equal(env.read("doc-parser-failed.api.json"), "existing artifact");
    for (const [parser, error] of [
      [{ command: "node", module: "./parser.mjs" }, /either a module or a command/],
      [{ module: "./parser.mjs", documentation_only: true }, /requires a parser command/],
      [{ builtin: "jsdoc", command: "node" }, /standalone jsdoc parser/],
      [{ builtin: "jsdoc", options: { source: "." } }, /requires a package coordinate/],
    ]) {
      env.write("doc-parser-invalid.json", { models: ["typescript.json"], doc_parsers: [parser] });
      const failed = env.run(["run", "--list", "--config", env.path("doc-parser-invalid.json")], 1);
      assert.match(failed.stderr, error);
    }
    for (const [count, message] of [[1, /unknown documentation edit target/], [2, /duplicate documentation edit/]]) {
      const edit = { id: "unknown", documentation: { markdown: "", summary: "" } };
      const response = { protocol_version: 1, edits: Array(count).fill(edit) };
      env.write("doc-parser-failed.json", {
        models: ["typescript.json"],
        doc_parsers: [{ command: "node", args: ["-e", `console.log(JSON.stringify(${JSON.stringify(response)}))`], documentation_only: true }],
        outputs: { model: { path: "doc-parser-failed.api.json" } },
      });
      const failed = env.run(["run", "--config", env.path("doc-parser-failed.json")], 1);
      assert.match(failed.stderr, message);
      assert.equal(env.read("doc-parser-failed.api.json"), "existing artifact");
    }
  },
};
