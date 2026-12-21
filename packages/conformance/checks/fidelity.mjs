import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCrawler } from "@graindocs/crawler";
import { symbol, target } from "./environment.mjs";

function* walk(nodes = []) {
  for (const node of nodes) {
    yield node;
    yield* walk(node.children);
  }
}

export const checks = {
  "structured-document-tree": env => {
    const [rust, typescript] = env.combined().packages;
    const docs = symbol(rust, "make").documentation;
    const tree = [...walk(docs.content)];
    assert.equal(tree.find(node => node.kind === "link").reference.target, target(rust, "Public"));
    assert.equal(tree.find(node => node.reference?.package?.name === "@grain/widget").reference.target,
      symbol(typescript, "Widget").id);
    assert.ok(tree.some(node => node.kind === "paragraph"));
  },
  "declaration-excerpt-links": env => {
    const model = env.combined();
    const crawler = createCrawler(model);
    const [rust, typescript] = model.packages;
    for (const item of [symbol(rust, "make"), symbol(typescript, "transform")]) {
      const resolved = crawler.resolveSignature(item.signature);
      assert.equal(resolved.parts.map(part => part.text).join(""), item.signature.text);
      assert.ok(resolved.parts.some(part => part.targets.some(target => target.symbol?.kind === "type-parameter")));
      for (const link of item.signature.excerpt_references) {
        const [start, end] = link.span;
        assert.equal(Buffer.from(item.signature.text).subarray(start, end).toString(), link.spelling);
      }
    }
    env.run(["markdown", env.path("combined.json"), "-o", env.path("fidelity-docs")]);
    const file = env.read("fidelity-docs/index.md").match(/grain-fixture@1\.2\.3\]\(([^)]+)\)/)[1];
    assert.match(env.read(`fidelity-docs/${file}`),
      /<pre><code class="language-rust">fn make[\s\S]*?href="[^"]+">Public<\/a>[\s\S]*?<\/code><\/pre>/);
  },
  "typed-event-navigation": env => {
    env.write("event-package.json", { name: "event-example", version: "1.0.0", types: "events.d.ts" });
    writeFileSync(env.path("events.d.ts"), `
      declare class AsyncEventEmitter<Events> {}
      export interface Café { id: string; }
      export interface EventMap { message: [payload: Café]; }
      export declare class Client extends AsyncEventEmitter<EventMap> {}
    `);
    env.run(["extract-typescript", "--manifest", env.path("event-package.json"), "--typescript", env.compiler(),
      "-o", env.path("events.api.json")]);
    writeFileSync(env.path("events.js"), `
      /** A message was received.
       * @event Client#message
       * @param {Café} payload The message payload.
       */
      client.emit("message", payload);
    `);
    env.write("event-extension.json", {
      input: {
        language: "extension", command: "node",
        args: [join(env.root, "examples/extensions/jsdoc/enrich.cjs")],
        options: { model: "events.api.json", package: "npm:event-example@1.0.0", source: ".", typescript: env.compiler() },
      },
      outputs: { model: { path: "events-enriched.api.json" } },
    });
    env.run(["run", "--config", env.path("event-extension.json")]);
    const model = env.json("events-enriched.api.json");
    const { command, args, options } = env.json("event-extension.json").input;
    env.write("event-edits.json", {
      models: ["events.api.json"],
      doc_parsers: [{ command, args, documentation_only: true, options: { ...options, model: undefined } }],
      outputs: { model: { path: "event-edits.api.json" } },
    });
    env.run(["run", "--config", env.path("event-edits.json")]);
    assert.deepEqual(env.json("event-edits.api.json"), model);
    const crawler = createCrawler(model);
    const [pkg] = model.packages;
    const relation = symbol(pkg, "Client").relations.find(relation => relation.kind === "emits");
    const event = crawler.resolve(relation.target);
    assert.equal(event.name, "message");
    assert.equal(event.documentation.summary, "A message was received.");
    assert.equal(event.documentation.content[1].attributes.name, "payload");
    assert.equal(crawler.resolveSignature(event.signature).parts.find(part => part.text === "Café").targets[0].symbol.name, "Café");
  },
  "sphinx-documentation-import": env => {
    writeFileSync(env.path("sphinx-api.html"), `
      <dl class="py class"><dt class="sig" id="demo.Widget">class Widget</dt><dd><p>A widget.</p></dd></dl>
      <dl class="py method">
        <dt class="sig" id="demo.Widget.read">read() → <a href="#demo.Widget">Widget</a><a class="headerlink" href="#demo.Widget.read">¶</a></dt>
        <dt class="sig">read(limit: <a href="https://docs.python.org/3/library/functions.html#int">int</a>) → Widget</dt>
        <dd><p>Read data.</p><div class="versionchanged"><p>Changed in version 2.0.</p></div>
        <dl class="field-list"><dt>Parameters</dt><dd><p>limit — byte count</p></dd></dl></dd>
      </dl>
    `);
    env.write("sphinx-grain.json", {
      input: {
        language: "extension", command: "python3",
        args: ["-B", join(env.root, "examples/extensions/sphinx/extract.py")],
        options: { name: "demo", version: "2.0.0", pages: { "sphinx-api.html": "https://example.org/api.html" } },
      },
      outputs: { model: { path: "sphinx.api.json" } },
    });
    env.run(["run", "--config", env.path("sphinx-grain.json")]);
    const model = env.json("sphinx.api.json");
    const crawler = createCrawler(model);
    const matches = crawler.lookup("pypi:demo@2.0.0", ["demo", "Widget", "read"]);
    assert.equal(matches.length, 2);
    assert.equal(matches[0].symbol.signature.excerpt_references[0].reference.target, matches[0].symbol.parent);
    assert.match(matches[1].symbol.signature.excerpt_references[0].reference.url, /^https:\/\/docs.python.org\//);
    const kinds = new Set([...walk(matches[0].symbol.documentation.content)].map(node => node.kind));
    assert.ok(kinds.has("admonition") && kinds.has("definition-list"));
    assert.doesNotMatch(matches[0].symbol.signature.text, /¶/);
  },
};
