import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { symbol, target } from "./environment.mjs";

const manifest = "fixtures/typescript-rollup/package.json";

export const checks = {
  "declaration-merging": env => {
    env.run(["extract-typescript", "--manifest", manifest, "--typescript", env.compiler(), "-o", env.path("merged.json")]);
    const pkg = env.json("merged.json").packages[0];
    const declarations = pkg.exports.filter(entry => entry.path.join(".") === "Mode");
    assert.equal(declarations.length, 2);
    assert.ok(target(pkg, "Mode.Light"));
    assert.ok(target(pkg, "Mode.parse"));
    const settings = symbol(pkg, "Settings");
    assert.equal(settings.documentation.links.find(link => link.label === "the enum").reference.target, symbol(pkg, "Mode", "enum").id);
    assert.equal(settings.documentation.links.find(link => link.label === "the namespace").reference.target, symbol(pkg, "Mode", "namespace").id);
  },
  "dts-rollup": env => {
    const declaration = rollup(env, "internal");
    assert.match(declaration, /interface Left/);
    assert.match(declaration, /interface Right/);
    assert.doesNotMatch(declaration, /from ["']\.\//);
    checkTypes(env, "internal", `
      import { fromLeft, fromRight, Mode, Primary } from "./internal.js";
      const left: "left" = fromLeft().detail.side;
      const right: "right" = fromRight().detail.side;
      const value: Mode = Mode.parse(left);
      const help: string = new Primary().help();
    `);
  },
  "dts-release-rollups": env => {
    const tiers = {
      internal: ["visible", "beta", "trial", "_implementation"],
      alpha: ["visible", "beta", "trial"],
      beta: ["visible", "beta"],
      public: ["visible"],
    };
    for (const [tier, properties] of Object.entries(tiers)) {
      const declaration = rollup(env, tier);
      for (const key of tiers.internal) {
        assert.equal(declaration.includes(`${key}:`), properties.includes(key));
      }
      checkTypes(env, tier, `
        import { Mode } from "./${tier}.js";
        import type { Theme } from "./${tier}.js";
        const automatic: Mode = Mode.Auto;
        const expected: Record<keyof Theme, true> = { ${properties.map(key => `${key}: true`).join(", ")} };
      `);
    }
  },
  "dts-trimming-comments": env => {
    const declaration = rollup(env, "public");
    assert.match(declaration, /Excluded from this release type: beta/);
    env.run(["rollup", "--manifest", manifest, "--typescript", env.compiler(), "--minimum", "public",
      "--omit-trimming-comments", "-o", env.path("quiet-public.d.ts")]);
    assert.doesNotMatch(env.read("quiet-public.d.ts"), /Excluded from this release type:/);
    checkTypes(env, "quiet-public", `
      import type { Theme } from "./quiet-public.js";
      const theme: Theme = { visible: "ready" };
    `);
  },
  "dts-collision-handling": env => {
    const declaration = rollup(env, "internal");
    assert.match(declaration, /interface Detail_2/);
    assert.match(declaration, /get_2 as fromRight/);
    checkTypes(env, "internal", `
      import { fromLeft, fromRight } from "./internal.js";
      const correct: "left" = fromLeft().detail.side;
      // @ts-expect-error Each private Detail refers to its own declaration.
      const wrong: "left" = fromRight().detail.side;
    `);
  },
  "dts-bundling": env => {
    env.run(["rollup", "--manifest", "fixtures/typescript-bundle/package.json", "--typescript", env.compiler(),
      "--bundle", "@grain/*", "-o", env.path("bundled.d.ts")]);
    const declaration = env.read("bundled.d.ts");
    assert.match(declaration, /interface Contract/);
    assert.doesNotMatch(declaration, /from "@grain\/support"/);
    assert.match(declaration, /from "@peer\/runtime"/);
    compileBundle(env, "bundled", `
      import type { Config, ExternalContract } from "./bundled.js";
      const tag: Config["contract"]["tag"] = "support";
      const version: Config["runtime"]["version"] = 4;
      const exported: ExternalContract["tag"] = tag;
    `);
  },
  "dts-module-forms": env => {
    env.run(["rollup", "--manifest", "fixtures/typescript-bundle/package.json", "--typescript", env.compiler(),
      "-o", env.path("esm.d.ts")]);
    const declaration = env.read("esm.d.ts");
    assert.match(declaration, /export type \{ Contract as ExternalContract \}/);
    assert.match(declaration, /export \* as Peer from "@peer\/runtime"/);
    compileBundle(env, "esm", `
      import type { FromStar, ExternalContract, Local, Peer } from "./esm.js";
      const tag: ExternalContract["tag"] = "support";
      const peer: Peer.Runtime["version"] = 4;
      const ready: FromStar = { ready: true };
      const namespaced: Local.FromStar = ready;
    `);
    env.run(["rollup", "--manifest", "fixtures/typescript-bundle/package.json", "--entry",
      "fixtures/typescript-bundle/types/cjs.d.cts", "--typescript", env.compiler(), "-o", env.path("cjs.d.cts")]);
    assert.match(env.read("cjs.d.cts"), /export = connect;/);
    compileBundle(env, "cjs", `
      import connect = require("./cjs.cjs");
      const value: number = connect("grain");
      const label: string = connect.label;
    `, "cts");
    const esm = rollup(env, "public");
    assert.match(esm, /_default as Primary/);
  },
  "extractor-config": env => {
    mkdirSync(env.path("base"));
    env.write("base/grain.json", {
      input: { language: "typescript", manifest: join(env.root, manifest), typescript: env.compiler() },
      outputs: {
        model: { path: "../configured.json" },
        reports: [{ path: "../configured.md", baseline: "../approved.md", minimum: "public" }],
        rollups: [{ path: "../configured.d.ts", minimum: "public" }],
      },
      messages: { extractor: { default: { severity: "error" } } },
    });
    env.write("child.json", {
      extends: "base/grain.json",
      messages: {
        extractor: { codes: {
          "grain-ts-missing-release-tag": { severity: "off" },
          "grain-link-forgotten-export": { severity: "warning" },
        } },
      },
      outputs: { metadata: "metadata-from-config.json", model: { minimum: "public" } },
    });
    env.run(["run", "--config", env.path("child.json"), "--update"]);
    env.run(["run", "--config", env.path("child.json")]);
    assert.match(env.read("configured.d.ts"), /PublicLeft/);
    assert.equal(env.read("configured.md"), env.read("approved.md"));
    const pkg = env.json("configured.json").packages[0];
    assert.ok(!pkg.diagnostics?.some(item => item.code === "grain-ts-missing-release-tag"));
    assert.equal(env.json("metadata-from-config.json").format_version, 1);
    env.write("base/grain.json", { extends: "../child.json" });
    assert.match(env.run(["run", "--config", env.path("child.json")], 1).stderr, /inheritance cycle/);
  },
  "doc-model-variants": env => {
    env.combined();
    env.run(["trim", env.path("combined.json"), "--minimum", "public", "-o", env.path("public.json")]);
    env.run(["trim", env.path("combined.json"), "--minimum", "public", "--include-referenced", "-o", env.path("public-private.json")]);
    const [rust, typescript] = env.json("public.json").packages;
    assert.equal(target(rust, "preview"), undefined);
    assert.equal(symbol(rust, "Preview"), undefined);
    assert.equal(symbol(typescript, "replace"), undefined);
    assert.equal(symbol(typescript, "Hidden"), undefined);
    assert.doesNotMatch(symbol(typescript, "Widget").documentation.markdown, /Internal implementation note/);
    assert.ok(!symbol(typescript, "Widget").documentation.links.some(link => link.private));
    assert.ok(symbol(env.json("public-private.json").packages[1], "Hidden"));
    const targets = symbol(rust, "make").documentation.links.map(link => link.reference.target);
    assert.ok(targets.includes(target(typescript, "Widget")));
  },
  "documentation-metadata": env => {
    env.run(["metadata", "-o", env.path("metadata.json")]);
    const metadata = env.json("metadata.json");
    assert.equal(metadata.format_version, 1);
    assert.match(metadata.extractor.version, /^\d+\.\d+\.\d+/);
    assert.deepEqual(metadata.documentation.release_tags, ["@internal", "@alpha", "@beta", "@public"]);
    assert.equal(metadata.documentation.body, "commonmark");
    env.run(["metadata", "--tsdoc", "-o", env.path("tsdoc-metadata.json")]);
    assert.deepEqual(env.json("tsdoc-metadata.json"), {
      tsdocVersion: "0.12",
      toolPackages: [{ packageName: "grain", packageVersion: metadata.extractor.version }],
    });
  },
  "universal-reference-yaml": env => {
    env.combined();
    env.run(["yaml", env.path("combined.json"), "-o", env.path("yaml")]);
    const files = readdirSync(env.path("yaml"));
    assert.equal(files.length, 3);
    const toc = JSON.parse(env.read("yaml/toc.yml"));
    assert.deepEqual(toc.items.map(item => item.name), ["grain-fixture", "@grain/widget"]);
    const pages = files.filter(file => file !== "toc.yml").map(file => {
      const [header, ...document] = env.read(join("yaml", file)).split("\n");
      assert.equal(header, "### YamlMime:UniversalReference");
      return { file, ...JSON.parse(document.join("\n")) };
    });
    const rust = pages.find(page => page.items.some(item => item.name === "grain-fixture"));
    const ts = pages.find(page => page.items.some(item => item.name === "@grain/widget"));
    const make = rust.items.find(item => item.name === "make");
    const widget = ts.items.find(item => item.name === "Widget");
    assert.equal(make.syntax.parameters[0].id, "value");
    assert.equal(make.syntax.return.type[0], "Public<T>");
    assert.ok(make.remarks.includes("xref:"));
    assert.ok(rust.references.some(reference => reference.uid === widget.uid && reference.href === ts.file));
    assert.ok(!rust.items.some(item => item.name === "preview"));
  },
  "markdown-documenter": env => {
    env.combined();
    const input = env.path("doc-models");
    env.run(["link", env.path("combined.json"), "-o", join(input, "model.json")]);
    env.run(["markdown", input, "-o", env.path("docs")]);
    const pages = readdirSync(env.path("docs")).map(file => [file, env.read(join("docs", file))]);
    assert.equal(pages.length, 3);
    assert.match(env.read("docs/index.md"), /API reference/);
    const [, rust] = pages.find(([, content]) => content.startsWith("# cargo:"));
    const [tsFile, ts] = pages.find(([, content]) => content.startsWith("# npm:"));
    const match = rust.match(new RegExp(`\\[the JavaScript widget\\]\\(${tsFile.replace(".", "\\.")}#(symbol-[a-z0-9]+)\\)`));
    assert.ok(match, "generated Rust page links to the TypeScript symbol");
    assert.ok(ts.includes(`id="${match[1]}"`), "the TypeScript page defines the linked anchor");
    assert.doesNotMatch(ts, /Internal implementation note|private overload notes/);
    assert.doesNotMatch(rust, /fn preview\(/);
  },
};

function rollup(env, tier) {
  env.run(["rollup", "--manifest", manifest, "--typescript", env.compiler(), "--minimum", tier, "-o", env.path(`${tier}.d.ts`)]);
  return env.read(`${tier}.d.ts`);
}

function checkTypes(env, tier, consumer) {
  const file = env.path(`consumer-${tier}.ts`);
  writeFileSync(file, consumer);
  const result = spawnSync(process.execPath, [join(env.compiler(), "bin", "tsc"), "--noEmit", "--strict", file], {
    cwd: dirname(file), encoding: "utf8",
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stdout + result.stderr);
}


function compileBundle(env, prefix, consumer, extension = "ts") {
  const file = env.path(`test-${prefix}.${extension}`);
  writeFileSync(file, consumer);
  const config = env.path(`tsconfig-${prefix}.json`);
  env.write(`tsconfig-${prefix}.json`, {
    extends: join(env.root, "fixtures/typescript-bundle/tsconfig.base.json"),
    compilerOptions: { noEmit: true, strict: true },
    files: [file],
  });
  const result = spawnSync(process.execPath, [join(env.compiler(), "bin", "tsc"), "-p", config], {
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stdout + result.stderr);
}
