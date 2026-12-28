# @graindoc/cli

Run `npx @graindoc/cli --help` or install `@graindoc/cli` as a development dependency and use `graindoc` from a package script.

The package manager installs a matching native binary through optional dependencies. Keep optional dependencies enabled. Supported systems are Linux, macOS and Windows on x64 and ARM64. The executable needs no Rust build tools to start. Individual extractors still require their [language tools](https://github.com/suneettipirneni/grain#user-content-getting-started).

## Start a project

```sh
npx graindoc init
npx graindoc --show-config
npx graindoc
```

Run these commands after installing the CLI locally and building your package. Initialization creates `graindoc.json` and links the bundled editor schema. `--show-config` prints resolved paths without loading inputs. The last command generates public artifacts in `dist/api`. Serve this directory to a Graindoc client.

Use `graindoc init --source catalog.py` for one Python file or `graindoc init --model catalog.api.json` for a saved model. Run `graindoc init --help` for language overrides and `graindoc init --print` to preview without writing. See the [configuration guide](https://github.com/suneettipirneni/grain/blob/main/docs/configuration.md).

## Export Markdown

Run `graindoc markdown api.json -o reference` to write a linked index and one Markdown file per package. To migrate from the preview site commands, remove `site`, add `"markdown": { "path": "reference" }` under `outputs`, and run `graindoc`. Use your docs framework for the HTML build, preview server and link checks.

## Read a project from Node

Build the inputs for your `graindoc.json` project first. Run this script from the project directory with Node 24.

```ts
import { extract } from "@graindoc/cli";

const model = await extract();
for (const pkg of model.packages) console.log(pkg.id.name);
```

Use `extract({ cwd: "packages/sdk" })` to start discovery in another directory or `extract({ config: "docs/graindoc.json" })` to select a file. In a workspace, use `extract({ filter: "sdk" })` to select one project. The promise rejects on extraction failure or an ambiguous project selection.

The shell equivalent is `graindoc --print-model`. Both return the linked model using the release filter in `outputs.model` and skip configured file outputs. Without that filter, the model includes internal declarations. Run `graindoc` to generate artifacts and check reports.

## Try Graindoc alongside API Extractor

From the package directory, run `graindoc init --api-extractor api-extractor.json --print`. Remove `--print` to create `graindoc.json`. After building declarations, run `graindoc` and `graindoc inspect .grain/api.json`. The importer copies the declaration entry, tsconfig and bundled packages from local JSONC configs. Keep upstream reports, diagnostics and publication jobs until you have [checked the differences](https://handbook.graindoc.dev/migration#start-from-api-extractor).

## Inspect generated declarations

Start with the package list. Select a package by name or copy its exact coordinate when several versions are present. For the [sample catalog](https://github.com/suneettipirneni/grain/blob/main/examples/fumadocs/catalog.api.json), try these commands after generating the model.

```sh
graindoc inspect
graindoc inspect --package @example/catalog
graindoc inspect --symbol Book.title
graindoc inspect --symbol findBook --overload 2 --json
```

The default input is `dist/api/model.json`. Pass a different model file as the first argument, for example `graindoc inspect catalog.api.json --symbol findBook`. Omit `--overload` to see all matching signatures. With `--json`, the result is an array of coordinates or export records. Copy a record’s `package`, `path` and optional `overload` into a client lookup. Only linked targets present in the dataset are shown. The default release filter is public. Use `--minimum beta` to include beta declarations if the input contains them.

## Generate TypeScript autocomplete

```sh
graindoc typegen dist/api/model.json -o src/grain.gen.ts
graindoc typegen dist/api/model.json -o src/grain.gen.ts --check
```

Omitting the arguments reads `dist/api/model.json` and writes `grain.gen.ts`. A saved model also works as the input. The catalog contains public linked exports. Unique package names resolve to exact coordinates. The generated module exports `catalog` for `bindCatalog` and `createApiHooks`. Add `"types": "src/grain.gen.ts"` to your project’s `outputs` to regenerate it on every build. Check a committed file against fresh inputs with `--check` before regeneration.
