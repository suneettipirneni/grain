import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { createCrawler } from "@graindoc/crawler";

function workspace(env, manager, scenario = "discovery") {
  const folder = `workspace-${manager}-${scenario}`;
  cpSync(join(env.root, "fixtures", manager), env.path(folder), {
    recursive: true, filter: source => basename(source) !== "node_modules",
  });
  const client = `grain-${manager}-client`;
  const manifest = env.json(`${folder}/package.json`);
  env.write(`${folder}/package.json`, { ...manifest, type: "module", types: "./index.d.ts" });
  env.write(`${folder}/widget/package.json`, {
    name: "@grain/widget", version: "2.3.4",
    exports: { ".": { import: { types: "./widget.d.mts" } } },
  });
  mkdirSync(env.path(`${folder}/node_modules/@grain`), { recursive: true });
  symlinkSync(env.path(`${folder}/widget`), env.path(`${folder}/node_modules/@grain/widget`), "junction");
  writeFileSync(env.path(`${folder}/index.d.ts`), `
    import type { Widget } from "@grain/widget";
    /** A factory for {@link npm:@grain/widget#Widget}. */
    export declare function make(): Widget;
  `);
  writeFileSync(env.path(`${folder}/widget/widget.d.mts`), "export interface Widget { value: string }");
  return { folder, client };
}

function verify(env, file, client) {
  const crawler = createCrawler(env.read(file));
  assert.equal([...crawler.packages()].length, 2);
  const [{ symbol: make }] = crawler.lookup(`npm:${client}@1.0.0`, ["make"]);
  const [{ symbol: widget }] = crawler.lookup("npm:@grain/widget@2.3.4", ["Widget"]);
  assert.equal(make.documentation.links[0].reference.target, widget.id);
}

function discovered(env, manager) {
  const { folder, client } = workspace(env, manager);
  const output = `${folder}/workspace.api.json`;
  env.write(`${folder}/grain.json`, {
    input: { language: "typescript-workspace", include_private: true, typescript: env.compiler(), offline: true },
    outputs: {
      model: { path: "workspace.api.json" },
      graph: "workspace.graph.json",
      markdown: { path: "docs" },
      yaml: { path: "yaml" },
    },
  });
  env.run(["run", "--config", env.path(`${folder}/grain.json`)]);
  verify(env, output, client);
  assert.ok(env.json(`${folder}/workspace.graph.json`).dependencies.some(edge =>
    edge.from.name === client && edge.to.name === "@grain/widget" && edge.to.version === "2.3.4"));
  assert.match(env.read(`${folder}/docs/index.md`), /@grain\/widget@2\.3\.4/);
  assert.match(env.read(`${folder}/yaml/toc.yml`), /@grain\/widget/);
}

export const checks = {
  "grain-projects": env => {
    const cwd = env.path("projects/packages");
    mkdirSync(cwd, { recursive: true });
    env.write("projects/grain.json", {
      projects: ["packages/*"],
      models: ["model.json"],
      outputs: { model: { path: "${projectDir}/api.json" } },
    });
    env.write("projects/model.json", { format_version: 1, packages: [] });
    for (const name of ["ui", "core"]) {
      mkdirSync(join(cwd, name));
      env.write(`projects/packages/${name}/grain.json`, { extends: "../../grain.json" });
    }
    const run = (...args) => execFileSync(env.bin, args, { cwd, encoding: "utf8", stdio: "pipe" });
    assert.match(run("--list"), /core[\\/]grain\.json\s+.*ui[\\/]grain\.json/);
    assert.throws(() => run("--filter", "missing"), /no project matches/);
    run("--filter", "ui");
    assert.ok(!existsSync(join(cwd, "core/api.json")));
    run();
    assert.deepEqual(env.json("projects/packages/core/api.json"), env.json("projects/packages/ui/api.json"));
    for (const [name, prefix] of [["core", "missing/../"], ["ui", ""]]) {
      env.write(`projects/packages/${name}/grain.json`, {
        extends: "../../grain.json",
        outputs: { model: { path: "../../" + prefix + "collision/api.json" } },
      });
    }
    assert.throws(() => run(), /output conflict/);
    assert.ok(!existsSync(join(cwd, "../collision")));
    env.write("projects/packages/core/grain.json", { site: {} });
    assert.throws(() => run(), /remove the retired site setting.*outputs.markdown/);
  },
  "npm-workspace-discovery": env => discovered(env, "npm"),
  "pnpm-workspace-discovery": env => discovered(env, "pnpm"),
  "workspace-subpath-discovery": env => {
    const { folder } = workspace(env, "pnpm", "subpaths");
    env.write(`${folder}/widget/package.json`, {
      name: "@grain/widget", version: "2.3.4",
      exports: {
        "./feature/*": { types: "./*.d.mts" },
        "./platform": { import: { types: "./widget.d.mts" } },
      },
    });
    env.write(`${folder}/grain.json`, {
      input: { language: "typescript-workspace", packages: ["@grain/widget"], typescript: env.compiler(), offline: true },
      outputs: { model: { path: "subpaths.api.json" } },
    });
    env.run(["run", "--config", env.path(`${folder}/grain.json`)]);
    const crawler = createCrawler(env.json(`${folder}/subpaths.api.json`));
    const [pkg] = crawler.packages();
    assert.deepEqual(crawler.entryPoints(pkg.id), [
      { path: "./feature/widget" }, { path: "./platform", conditions: ["import"] },
    ]);
    const at = path => crawler.lookup(pkg.id, ["Widget"], { entryPoint: { path } })[0]?.symbol;
    assert.equal(at("./feature/widget").id, at("./platform").id);
    assert.equal(crawler.lookup(pkg.id, ["Widget"]).length, 0);
  },
  "workspace-package-selection": env => {
    const { folder, client } = workspace(env, "pnpm", "selection");
    const config = `${folder}/grain.json`;
    const original = env.json(`${folder}/package.json`);
    env.write(`${folder}/package.json`, { ...original, types: "./absent.d.ts" });
    const input = {
      language: "typescript-workspace", packages: [client, "@grain/widget"], typescript: env.compiler(), offline: true,
    };
    const outputs = { model: { path: "selection.api.json" } };
    env.write(config, { input, outputs });
    const rejected = env.run(["run", "--config", env.path(config)], 1);
    assert.match(rejected.stderr, /cannot extract grain-pnpm-client: declaration file .*absent\.d\.ts is missing/);

    env.write(config, { input: { ...input, skip_missing: true }, outputs });
    const skipped = env.run(["run", "--config", env.path(config)]);
    assert.match(skipped.stderr, /Skipping grain-pnpm-client/);
    assert.deepEqual(env.json(`${folder}/selection.api.json`).packages.map(pkg => pkg.id.name), ["@grain/widget"]);

    env.write(config, { input: { ...input, packages: ["@grain/typo"] }, outputs });
    const unknown = env.run(["run", "--config", env.path(config)], 1);
    assert.match(unknown.stderr, /workspace packages were not selected: @grain\/typo/);
    assert.equal(env.json(`${folder}/selection.api.json`).packages.length, 1);

    env.write(`${folder}/package-lock.json`, {});
    env.write(config, { input: { ...input, packages: ["@grain/widget"] }, outputs });
    env.run(["run", "--config", env.path(config)]);
    const { packageManager, ...withoutManager } = original;
    assert.match(packageManager, /^pnpm@/);
    env.write(`${folder}/package.json`, withoutManager);
    const ambiguous = env.run(["run", "--config", env.path(config)], 1);
    assert.match(ambiguous.stderr, /multiple JavaScript package manager files/);
  },
  "multiple-project-inputs": env => {
    const { folder, client } = workspace(env, "npm", "explicit");
    env.run(["resolve", "npm", env.path(folder), "--offline", "-o", env.path(`${folder}/workspace.graph.json`)]);
    env.write(`${folder}/base.json`, {
      inputs: ["package.json", "widget/package.json"].map(manifest => ({
        language: "typescript", manifest, typescript: env.compiler(),
      })),
      graphs: ["workspace.graph.json"],
    });
    env.write("combined-workspace.json", {
      extends: `./${folder}/base.json`,
      outputs: {
        model: { path: "combined-workspace.api.json" },
        rollups: [{ package: client, path: "client.d.ts" }],
      },
    });
    env.run(["run", "--config", env.path("combined-workspace.json")]);
    verify(env, "combined-workspace.api.json", client);
    assert.match(env.read("client.d.ts"), /function make\(\): Widget/);
  },
};
