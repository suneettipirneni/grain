import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { symbol, target } from "./environment.mjs";

export const checks = {
  "grain-project-model": async env => {
    const cwd = env.path("direct package");
    mkdirSync(cwd);
    env.write("direct package/package.json", { name: "shelf", version: "1.0.0", types: "index.d.ts" });
    env.write("direct package/tsconfig.json", { files: ["index.d.ts"] });
    writeFileSync(join(cwd, "index.d.ts"), "/** @public */ export interface Shelf {}");
    env.write("direct package/base.json", {
      input: { language: "typescript", manifest: "package.json", entry: "index.d.ts" },
    });
    env.write("direct package/grain.json", {
      extends: "./base.json",
      outputs: { model: { path: "saved.json", minimum: "public" }, fragments: { path: "fragments" } },
    });
    const run = (...args) => spawnSync(env.bin, args, { cwd, encoding: "utf8" });
    const direct = run("--print-model");
    assert.equal(direct.status, 0, direct.stderr);
    assert.notEqual(run("--print-model", "--update").status, 0);
    assert.notEqual(run("extract-typescript", "--api-extractor", "other.json").status, 0);
    const model = JSON.parse(direct.stdout);
    assert.ok(symbol(model.packages[0], "Shelf"));

    // Resolve the same versioned optional dependency as an installed wrapper.
    const wrapper = env.path("wrapper");
    mkdirSync(wrapper);
    for (const file of ["src", "package.json"]) {
      cpSync(join(env.root, "packages/cli", file), join(wrapper, file), { recursive: true });
    }
    const platform = `wrapper/node_modules/@graindoc/cli-${process.platform}-${process.arch}`;
    mkdirSync(env.path(platform + "/bin"), { recursive: true });
    env.write(platform + "/package.json", { version: env.json("wrapper/package.json").version });
    copyFileSync(env.bin, env.path(platform + "/bin/" + (process.platform === "win32" ? "grain.exe" : "grain")));
    const { extract } = await import(pathToFileURL(join(wrapper, "src/index.mjs")));
    mkdirSync(join(cwd, "nested"));
    assert.deepEqual(await extract({ cwd: join(cwd, "nested") }), model);
    assert.deepEqual(await extract({ cwd, config: "grain.json" }), model);
    env.write("direct package/workspace.json", { projects: ["grain.json", "base.json"] });
    const workspace = { cwd, config: "workspace.json" };
    await assert.rejects(extract(workspace), /requires one project/);
    assert.deepEqual(await extract({ ...workspace, filter: "grain.json" }), model);
    await assert.rejects(extract({ cwd, config: "missing.json" }), /missing.json/);
    await assert.rejects(extract({ cwd, apiExtractor: "other.json" }), /Unknown extract option/);
    assert.equal(existsSync(join(cwd, "saved.json")), false);
    assert.equal(existsSync(join(cwd, "fragments")), false);
    const saved = run("run");
    assert.equal(saved.status, 0, saved.stderr);
    assert.deepEqual(env.json("direct package/saved.json"), model);
  },
  "api-extractor-init": env => {
    const cwd = env.path("ae-import");
    mkdirSync(cwd);
    env.write("ae-import/package.json", { name: "shelf", version: "1.0.0" });
    env.write("ae-import/tsconfig.docs.json", { files: ["index.d.ts"] });
    writeFileSync(env.path("ae-import/index.d.ts"), "/** @public */ export interface Shelf {}");
    writeFileSync(env.path("ae-base.json"), `{
      // The project token is relative to the leaf package.
      "compiler": {"tsconfigFilePath": "<projectFolder>/tsconfig.docs.json"},
      "mainEntryPointFilePath": "<projectFolder>/old.d.ts",
      "bundledPackages": ["external"],
    }`);
    env.write("ae-import/api-extractor.json", {
      extends: "../ae-base.json", mainEntryPointFilePath: "<projectFolder>/index.d.ts",
      bundledPackages: [], docModel: { enabled: true, apiJsonFilePath: "<projectFolder>/docs.api.json" },
    });
    env.write("ae-import/docs.api.json", { original: true });
    const init = (...args) => spawnSync(env.bin, ["init", "--api-extractor", "api-extractor.json", ...args],
      { cwd, encoding: "utf8" });
    const preview = init("--print");
    assert.equal(preview.status, 0, preview.stderr);
    assert.equal(existsSync(env.path("ae-import/graindoc.json")), false);
    assert.deepEqual(JSON.parse(preview.stdout).input, { language: "typescript", manifest: "package.json",
      entry: "index.d.ts", tsconfig: "tsconfig.docs.json", bundle: [] });
    assert.equal(init().status, 0);
    assert.match(init().stderr, /already exists/);
    env.run(["run", "--config", env.path("ae-import/graindoc.json")]);
    assert.equal(env.json("ae-import/.grain/api.json").packages[0].id.name, "shelf");
    assert.deepEqual(env.json("ae-import/docs.api.json"), { original: true });
    assert.match(env.run(["inspect", env.path("ae-import/.grain/fragments"), "--symbol", "Shelf"]).stdout, /Shelf/);
    env.write("ae-import/api-extractor.json", { extends: "./api-extractor.json" });
    assert.match(init("--print").stderr, /cyclic/);
    env.write("ae-import/api-extractor.json", { compiler: { overrideTsconfig: {} } });
    assert.match(init("--print").stderr, /overrideTsconfig/);
  },
  "cli-inspect": env => {
    const model = "examples/fumadocs/catalog.api.json";
    const fragments = env.path("inspect");
    env.run(["fragment", model, "-o", fragments]);
    function inspect(...args) {
      const read = input => JSON.parse(env.run(["inspect", input, "--json", ...args]).stdout);
      const result = read(fragments);
      assert.deepEqual(result, read(model));
      return result;
    }
    assert.deepEqual(inspect(), ["npm:@example/catalog@1.0.0", "pypi:catalog-tools@1.0.0"]);
    const exports = inspect("--package", "@example/catalog");
    assert.ok(exports.some(row => row.path.join(".") === "Book.title" && row.kind === "property"));
    assert.deepEqual(inspect("--symbol", "findBook").map(row => row.overload), [1, 2]);
    const [isbn] = inspect("--symbol", "findBook", "--overload", "2");
    assert.match(isbn.signature, /isbn: string/);
    assert.match(env.run(["inspect", fragments, "-s", "findBook", "--overload", "3"], 1).stderr, /--overload 2/);
  },
  "typescript-bundled-reexports": env => {
    const app = "typescript-reexports";
    const dep = `${app}/node_modules/reexport-library`;
    mkdirSync(env.path(dep), { recursive: true });
    env.write(`${app}/package.json`, { name: app, version: "1.0.0", types: "index.d.ts" });
    env.write(`${dep}/package.json`, { name: "reexport-library", version: "1.0.0", types: "index.d.ts" });
    writeFileSync(env.path(`${app}/index.d.ts`), `
      export * from "reexport-library";
      export { Tools as Toolkit, Shared as ForeignShared } from "reexport-library";
      export declare class Shared { readonly status: string; }
    `);
    writeFileSync(env.path(`${dep}/index.d.ts`), `
      export * as Tools from "./tools";
      declare namespace Internal { const version: string; }
      export { Internal as PublicTools };
      export declare class Shared { get status(): number; }
    `);
    writeFileSync(env.path(`${dep}/tools.d.ts`), "export declare const run: () => void;");
    const config = {
      input: { language: "typescript", manifest: `${app}/package.json`, typescript: env.compiler() },
      outputs: { model: { path: "reexport-input.api.json" } },
    };
    env.write("reexport-input.json", config);
    env.run(["run", "--config", env.path("reexport-input.json")]);
    const [external] = env.json("reexport-input.api.json").packages;
    const references = new Map(external.exports.map(item => [item.path.join("."), item.target]));
    for (const [alias, name] of [["Tools", "Tools"], ["Toolkit", "Tools"], ["PublicTools", "PublicTools"]]) {
      assert.deepEqual(references.get(alias)?.path, [name]);
      assert.equal(references.get(alias).package.name, "reexport-library");
    }
    config.input.bundle = ["reexport-library"];
    env.write("reexport-input.json", config);
    env.run(["run", "--config", env.path("reexport-input.json")]);
    const [bundled] = env.json("reexport-input.api.json").packages;
    assert.ok(target(bundled, "Tools.run"));
    assert.ok(target(bundled, "Toolkit.run"));
    const local = target(bundled, "Shared");
    const foreign = target(bundled, "ForeignShared");
    assert.ok(local && foreign && local !== foreign);
    const fields = bundled.symbols.filter(item => item.name === "status" && item.kind === "property");
    assert.equal(new Set(fields.map(item => item.id)).size, 2);
    assert.deepEqual(new Set(fields.map(item => item.parent)), new Set([local, foreign]));
  },
  "typescript-merged-release-kinds": env => {
    mkdirSync(env.path("release-kinds"));
    env.write("release-kinds/package.json", { name: "merged-release-kinds", version: "1.0.0", types: "index.d.ts" });
    writeFileSync(env.path("release-kinds/index.d.ts"), `
      /** @internal */
      export interface Collection { hidden(): void; }
      /** A public collection. */
      export declare class Collection { get(): string; }
    `);
    env.run(["extract-typescript", "--manifest", env.path("release-kinds/package.json"), "--typescript", env.compiler(),
      "-o", env.path("release-kinds.api.json")]);
    const [pkg] = env.json("release-kinds.api.json").packages;
    assert.equal(symbol(pkg, "Collection", "class").release, "public");
    assert.equal(symbol(pkg, "Collection", "interface").release, "internal");
    assert.equal(symbol(pkg, "get", "method").release, "public");
    assert.equal(symbol(pkg, "hidden", "method").release, "internal");
  },
  "typescript-native-default": env => {
    env.run(["extract-typescript", "--manifest", "fixtures/npm/widget/package.json", "-o", env.path("default-compiler.json")]);
    const [pkg] = env.json("default-compiler.json").packages;
    const references = symbol(pkg, "transform").signature.result_type.references;
    const standardLibrary = references.find(link => link.spelling === "Promise")?.reference;
    assert.equal(standardLibrary?.package.name, "typescript");
    assert.match(standardLibrary.package.version, /^7\./);
    assert.match(standardLibrary.url, /^https:\/\/github\.com\/microsoft\/TypeScript\/blob\/[a-f0-9]{40}\/tsc\/internal\/bundled\/libs\/lib\.es5\.d\.ts$/);
  },
  "portable-doc-model": env => {
    const [pkg] = env.combined().packages;
    const make = symbol(pkg, "make");
    assert.equal(env.combined().format_version, 1);
    assert.deepEqual(pkg.id, { ecosystem: "cargo", name: "grain-fixture", version: "1.2.3" });
    assert.equal(make.signature.text, "fn make<T>(value: T) -> Public<T>");
    assert.equal(make.documentation.summary, "Creates a [Public].");
    assert.equal(make.source.file, "src/lib.rs");
    assert.equal(make.documentation.links.find(link => link.label === "the JavaScript widget").reference.target,
      "npm:@grain/widget@2.3.4#Widget:interface");
  },
  "entry-point-exports": env => {
    const pkg = env.rust();
    assert.equal(symbol(pkg, "Inner").id, target(pkg, "Public"));
    assert.equal(symbol(pkg, "into_inner").id, target(pkg, "Public.into_inner"));
    assert.equal(target(pkg, "hidden.Inner"), undefined);
    assert.equal(target(pkg, "private.Forgotten"), undefined);
    assert.equal(target(pkg, "concealed"), undefined);
    assert.ok(target(pkg, "FromGlob"));
    assert.ok(target(pkg, "exported_module.VALUE"));
    const shadowed = pkg.exports.filter(item => item.path.join(".") === "shadowed");
    assert.equal(shadowed.length, 1);
    assert.equal(shadowed[0].target.target, "cargo:grain-fixture@1.2.3#shadowed:function");
  },
  "typescript-entry-point": env => {
    const pkg = env.typescript();
    assert.equal(pkg.language, "typescript");
    assert.equal(target(pkg, "Widget"), symbol(pkg, "Widget").id);
    assert.equal(target(pkg, "Widget.value"), symbol(pkg, "value").id);
    assert.ok(symbol(pkg, "Hidden"));
    assert.equal(target(pkg, "Hidden"), undefined);
    assert.ok(!pkg.diagnostics.some(diagnostic => diagnostic.severity === "error"));
  },
  "overloads": env => {
    const pkg = env.typescript();
    const overloads = pkg.symbols.filter(item => item.name === "make");
    assert.equal(new Set(overloads.map(item => item.id)).size, 2);
    assert.deepEqual(overloads.map(item => item.overload), [1, 2]);
    const widget = symbol(pkg, "Widget");
    assert.equal(widget.documentation.links.find(link => link.label === "the string overload").reference.target, overloads[1].id);
  },
  "type-signatures": env => {
    const make = symbol(env.rust(), "make");
    assert.deepEqual(make.signature.type_parameters, ["T"]);
    assert.deepEqual(make.signature.parameters.map(({ name, type_text }) => ({ name, type_text })), [{ name: "value", type_text: "T" }]);
    assert.equal(make.signature.result, "Public<T>");
    const widget = symbol(env.typescript(), "Widget");
    assert.deepEqual(widget.signature.type_parameters, ["T = string"]);
  },
  "source-locations": env => {
    const rust = symbol(env.rust(), "make").source;
    const ts = symbol(env.typescript(), "Widget").source;
    assert.equal(rust.file, "src/lib.rs");
    assert.equal(ts.file, "dist/index.d.ts");
    for (const span of [rust, ts]) {
      assert.equal(span.file.startsWith("/"), false);
      assert.ok(span.start[0] > 0);
      assert.ok(span.end[0] >= span.start[0]);
    }
  },
  "declaration-maps": env => {
    env.run(["extract-typescript", "--manifest", "fixtures/typescript-source-map/package.json", "--typescript", env.compiler(), "-o", env.path("mapped.json")]);
    const pkg = env.json("mapped.json").packages[0];
    assert.equal(symbol(pkg, "mapped").source.file, "src/index.ts");
    assert.equal(symbol(pkg, "mapped").source.start[0], 6);
    const diagnostic = pkg.diagnostics.find(item => item.code === "ts2304");
    assert.equal(diagnostic.source.file, "src/index.ts");
    assert.equal(diagnostic.source.start[0], 12);
  },
  "typescript-config": env => {
    const manifest = "fixtures/typescript-bundle/package.json";
    env.run(["extract-typescript", "--manifest", manifest, "--typescript", env.compiler(), "-o", env.path("tsconfig-result.json")]);
    const [pkg] = env.json("tsconfig-result.json").packages;
    assert.ok(!pkg.diagnostics?.some(item => item.severity === "error"));
    const references = symbol(pkg, "contract").signature.references;
    assert.deepEqual(references[0].package, { ecosystem: "npm", name: "@grain/support", version: "2.0.0" });
    env.run(["extract-typescript", "--manifest", manifest, "--typescript", env.compiler(),
      "--tsconfig", "fixtures/typescript-bundle/tsconfig.strict.json", "-o", env.path("strict-lib.json")]);
    assert.ok(env.json("strict-lib.json").packages[0].diagnostics.some(item => item.code === "ts2304" && item.message.includes("MissingInLib")));
  },
  "accessor-documentation": env => {
    const pkg = checkedDocs(env);
    const properties = pkg.exports.filter(entry => entry.path.join(".") === "Counter.count");
    assert.equal(properties.length, 1);
    const property = pkg.symbols.find(item => item.id === properties[0].target.target);
    assert.equal(property.kind, "property");
    assert.equal(property.signature.result, "number");
    assert.equal(property.documentation.summary, "Number of entries.");
    assert.ok(pkg.diagnostics.some(item => item.code === "grain-ts-setter-with-docs" && item.symbol === property.id));
  },
  "release-validation": env => {
    const pkg = checkedDocs(env);
    const codes = new Set(pkg.diagnostics.map(item => item.code));
    for (const code of ["missing-release-tag", "extra-release-tag", "different-release-tags", "internal-mixed-release-tag",
      "internal-missing-underscore", "incompatible-release-tag", "misplaced-package-tag", "package-release-tag"]) {
      assert.ok(codes.has(`grain-ts-${code}`), code);
    }
    assert.ok(!pkg.diagnostics.some(item => item.message.startsWith("mixed ")));
    assert.equal(symbol(pkg, "inherited").release, "beta");
    assert.equal(symbol(pkg, "tooWide").release, "internal");
    assert.equal(pkg.symbols.find(item => !item.path.length).documentation.summary, "Package-level text.");
    assert.ok(!pkg.diagnostics.some(item => item.message.startsWith("inherited ") || item.message.startsWith("innocent ")));
  },
  "custom-doc-tags": env => {
    const pkg = checkedDocs(env);
    const custom = symbol(pkg, "custom");
    const diagnostics = pkg.diagnostics.filter(item => item.symbol === custom.id);
    assert.ok(diagnostics.some(item => item.code === "grain-doc-unknown-tag" && item.message.includes("@mystery")));
    assert.ok(diagnostics.some(item => item.code === "grain-doc-malformed-tag" && item.message.includes("@param")));
    assert.ok(diagnostics.some(item => item.code === "grain-doc-duplicate-tag" && item.message.includes("@platform")));
    assert.ok(!diagnostics.some(item => item.code === "grain-doc-unknown-tag" && /@platform|@glyph/.test(item.message)));
    assert.ok(custom.documentation.sections.some(section => section.kind === "glyph" && section.markdown === "warning"));
    assert.equal(pkg.extensions.tsdoc.tags.platform.syntaxKind, "block");
  },
  "tsdoc-package-config": env => {
    const directory = "tsdoc-project/node_modules/@fixture/config";
    mkdirSync(env.path(`${directory}/extends`), { recursive: true });
    env.write("tsdoc-project/package.json", { name: "tsdoc-project", version: "1.0.0", types: "index.d.ts" });
    env.write("tsdoc-project/tsdoc.json", { extends: ["@fixture/config/extends/base.json"] });
    env.write(`${directory}/package.json`, { name: "@fixture/config", exports: { ".": "./index.js" } });
    env.write(`${directory}/extends/base.json`, {
      tagDefinitions: [{ tagName: "@platform", syntaxKind: "block" }],
    });
    writeFileSync(env.path("tsdoc-project/index.d.ts"), "/** @platform desktop */\nexport declare const example: string;\n");
    env.run(["extract-typescript", "--manifest", env.path("tsdoc-project/package.json"), "--typescript",
      env.compiler(), "-o", env.path("tsdoc-project.api.json")]);
    const [pkg] = env.json("tsdoc-project.api.json").packages;
    assert.equal(pkg.extensions.tsdoc.tags.platform.syntaxKind, "block");
    assert.ok(!pkg.diagnostics.some(item => item.code === "grain-doc-unknown-tag"));
  },
  "rust-stability": env => {
    env.run(["extract", "--manifest-path", "fixtures/rust-stability/Cargo.toml", "--features", "extra", "--offline", "-o", env.path("stability.json")]);
    const pkg = env.json("stability.json").packages[0];
    const stable = symbol(pkg, "stable_native");
    assert.match(stable.signature.text, /const unsafe extern "C" fn stable_native/);
    assert.equal(stable.extensions.rust.stability.feature, "grain_stable");
    assert.equal(stable.extensions.rust.const_stability.feature, "grain_stable");
    const bounded = symbol(pkg, "bounded");
    assert.match(bounded.signature.text, /<'a, T>.*\nwhere\n    T: Copy \+ 'a,/);
    assert.equal(bounded.extensions.rust.stability.feature, "grain_preview");
    assert.match(JSON.stringify(symbol(pkg, "conditional").extensions.rust.attributes), /doc\(cfg/);
  },
  "structured-docs": env => {
    const docs = symbol(env.typescript(), "describe").documentation;
    assert.equal(docs.summary, "Describes a value.");
    assert.deepEqual(docs.sections, [
      { kind: "remarks", markdown: "One remark." },
      { kind: "typeParam", name: "T", markdown: "The value type." },
      { kind: "param", name: "value", markdown: "The input." },
      { kind: "returns", markdown: "Its text." },
      { kind: "example", markdown: "describe(1)" },
      { kind: "example", markdown: "describe(true)" },
    ]);
    const rustDocs = symbol(env.rust(), "make").documentation;
    assert.match(rustDocs.sections.find(section => section.kind === "examples").markdown, /grain_fixture::make/);
  },
  "deprecation": env => {
    assert.deepEqual(symbol(env.rust(), "OLD").deprecation, { since: "1.2.0", note: "use make" });
    assert.deepEqual(symbol(env.typescript(), "old").deprecation, { since: null, note: "Use make." });
  },
  "rustdoc-input": env => {
    assert.equal(target(env.rust(), "optional"), undefined);
    env.run(["extract", "--manifest-path", "fixtures/rust-api/Cargo.toml", "--offline", "--features", "extra", "-o", env.path("feature.json")]);
    assert.ok(target(env.json("feature.json").packages[0], "optional"));
  },
  "rust-members": env => {
    const pkg = env.rust();
    assert.ok(target(pkg, "Driver.Output"));
    assert.ok(target(pkg, "State.Waiting.ticks"));
    assert.ok(target(pkg, "State.impl Driver.drive"));
    assert.ok(target(pkg, "Public.0"));
    const implementation = pkg.symbols.find(item => item.id === target(pkg, "State.impl Driver"));
    assert.equal(implementation.relations.find(relation => relation.kind === "implements").target.target, target(pkg, "Driver"));
  },
  "rust-associated-types": env => {
    const pkg = env.rust();
    const associated = target(pkg, "Driver.Output");
    const drive = pkg.symbols.find(item => item.id === target(pkg, "Driver.drive"));
    const binding = pkg.symbols.find(item => item.id === target(pkg, "State.impl Driver.Output"));
    assert.equal(drive.signature.result_type.text, "Self::Output");
    assert.equal(drive.signature.result_type.references.find(link => link.spelling === "Output").reference.target, associated);
    assert.equal(binding.kind, "associated-type");
    assert.equal(binding.signature.declared_type.text, "u32");
    assert.equal(binding.parent, target(pkg, "State.impl Driver"));
  },
  "rust-blanket-implementations": env => {
    const pkg = env.rust();
    const record = target(pkg, "LinkedRecord");
    const implementations = pkg.symbols.filter(item => item.parent === record && item.kind === "implementation");
    const blanket = implementations.find(item => item.extensions?.rust?.is_blanket && /\bInto</.test(item.signature.text));
    assert.match(blanket.signature.text, /\nwhere\n    U: From<T>,/);
    assert.equal(blanket.relations.find(link => link.kind === "implementation-of").target.target, record);
    assert.ok(blanket.relations.some(link => link.kind === "implements" && link.target.path.includes("Into")));
    assert.ok(implementations.some(item => item.extensions?.rust?.is_synthetic));
  },
};


function checkedDocs(env) {
  env.run(["extract-typescript", "--manifest", "fixtures/typescript-docs/package.json", "--typescript", env.compiler(), "-o", env.path("custom.json")]);
  return env.json("custom.json").packages[0];
}
