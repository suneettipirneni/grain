import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createCrawler } from "@graindocs/crawler";
import { symbol, target } from "./environment.mjs";

function links(type) {
  assert.ok(type, "expected a structured type");
  return type.references ?? [];
}

function linked(type, spelling) {
  return links(type).find(item => item.spelling === spelling)?.reference.target;
}

export const checks = {
  "contextual-type-links": env => {
    const model = env.combined();
    const [rust, ts] = model.packages;
    const make = symbol(rust, "make");
    assert.equal(make.signature.result_type.text, "Public<T>");
    assert.equal(linked(make.signature.result_type, "Public"), target(rust, "Public"));
    assert.equal(linked(make.signature.parameters[0].type, "Public"), undefined);
    const binding = make.signature.generics[0].binding;
    assert.equal(linked(make.signature.result_type, "T"), binding);
    assert.equal(linked(make.signature.parameters[0].type, "T"), binding);
    const exchange = symbol(rust, "exchange");
    assert.equal(linked(exchange.signature.parameters[0].type, "Public"), target(rust, "Public"));
    assert.equal(linked(exchange.signature.result_type, "State"), target(rust, "State"));
    assert.equal(linked(exchange.signature.constraints[0], "Source"), target(rust, "Source"));
    assert.equal(linked(symbol(rust, "Derived").signature.heritage[0].type, "Source"), target(rust, "Source"));
    assert.equal(linked(symbol(rust, "drive", "method").signature.result_type, "Output"), target(rust, "Driver.Output"));
    assert.equal(linked(symbol(rust, "Pair").signature.generics[0].default, "Public"), target(rust, "Public"));
    const field = rust.symbols.find(item => item.id === target(rust, "LinkedRecord.value"));
    assert.equal(linked(field.signature.declared_type, "Public"), target(rust, "Public"));

    const transform = symbol(ts, "transform");
    assert.equal(linked(transform.signature.result_type, "Request"), undefined);
    assert.equal(linked(transform.signature.parameters[0].type, "Request"), target(ts, "Request"));
    assert.equal(linked(transform.signature.generics[0].bounds[0], "Request"), target(ts, "Request"));
    assert.equal(linked(transform.signature.generics[0].default, "Request"), target(ts, "Request"));
    assert.equal(linked(transform.signature.result_type, "T"), transform.signature.generics[0].binding);
    assert.equal(linked(symbol(ts, "Detailed").signature.heritage[0].type, "Reply"), target(ts, "Reply"));
    assert.equal(linked(symbol(ts, "Outcome").signature.declared_type, "Reply"), target(ts, "Reply"));
    const member = ts.symbols.find(item => item.id === target(ts, "InputShape.request"));
    assert.equal(linked(member.signature.declared_type, "Request"), target(ts, "Request"));
    const promise = links(transform.signature.result_type).find(link => link.spelling === "Promise");
    assert.match(promise.reference.url,
      /^https:\/\/(?:github\.com\/microsoft\/TypeScript\/blob\/(?:v[^/]+\/src\/lib\/|[a-f0-9]{40}\/tsc\/internal\/bundled\/libs\/)|cdn\.jsdelivr\.net\/npm\/@typescript\/typescript-linux-x64@[^/]+\/lib\/)/);
  },
  "consumer-type-drilldown": env => {
    env.combined();
    env.run(["trim", env.path("combined.json"), "--minimum", "public", "-o", env.path("public-types.json")]);
    const models = env.json("public-types.json");
    const [rust, ts] = models.packages;
    const crawler = createCrawler(models);
    const make = symbol(rust, "make");
    const result = crawler.resolveType(make.signature.result_type);
    assert.deepEqual(result.parts.map(part => part.text), ["Public", "<", "T", ">"]);
    assert.deepEqual(result.parts.flatMap(part => part.targets.map(target => target.symbol.kind)), ["struct", "type-parameter"]);

    const transform = symbol(ts, "transform");
    const types = crawler.resolveType(transform.signature.result_type);
    assert.equal(types.parts.map(part => part.text).join(""), transform.signature.result_type.text);
    assert.equal(types.parts.filter(part => part.text === "Reply" && part.targets[0].symbol.name === "Reply").length, 2);
    for (const ref of links(transform.signature.result_type)) {
      const [start, end] = ref.span;
      assert.equal(Buffer.from(transform.signature.result_type.text).subarray(start, end).toString(), ref.spelling);
    }

    env.run(["markdown", env.path("public-types.json"), "-o", env.path("type-docs")]);
    const index = env.read("type-docs/index.md");
    const match = index.match(/grain-fixture@1\.2\.3\]\(([^)]+)\)/);
    assert.ok(match);
    const page = env.read(`type-docs/${match[1]}`);
    const linkedReturn = page.match(/\*\*Returns\*\* \[Public\]\([^)]*\)&lt;\[T\]\([^)]*#(symbol-[a-f0-9]+)\)&gt;/);
    assert.ok(linkedReturn);
    assert.ok(page.includes(`id="${linkedReturn[1]}"`), "generic type has a rendered anchor");
  },
  "merged-type-drilldown": env => {
    env.write("package.json", { name: "merged-types", version: "1.0.0", types: "index.d.ts" });
    writeFileSync(env.path("index.d.ts"), `
      interface Result<T> { first: T; }
      interface Result<T> { second: T; }
      interface Result<T> { third: T; }
      export declare function get(): Result<string>;
    `);
    env.run(["extract-typescript", "--manifest", env.path("package.json"), "--typescript", env.compiler(),
      "-o", env.path("merged-types.json")]);
    const model = env.json("merged-types.json");
    const [output] = model.packages;
    const crawler = createCrawler(model);
    const get = symbol(output, "get");
    const type = crawler.resolveType(get.signature.result_type);
    assert.equal(type.parts[0].targets.length, 1);
    const primary = type.parts[0].targets[0].symbol;
    const parts = primary.relations.filter(relation => relation.kind === "merged-declaration")
      .map(relation => crawler.resolve(relation.target));
    assert.equal(parts.length, 2);
    assert.ok(parts.every(part => crawler.resolve(part.relations[0].target) === primary));
    const parents = new Set([primary, ...parts].map(part => part.id));
    const fields = output.symbols.filter(item => parents.has(item.parent) && item.kind !== "type-parameter");
    assert.deepEqual(fields.map(item => item.name).sort(), ["first", "second", "third"]);
    for (const field of fields) {
      const links = crawler.resolveType(field.signature.declared_type).parts[0].targets;
      assert.equal(links.length, 1);
      assert.equal(links[0].symbol.id, crawler.symbol(field.parent).signature.generics[0].binding);
    }
  },
};
