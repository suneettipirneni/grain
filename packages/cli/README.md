# @graindocs/cli

Run `npx @graindocs/cli --help` or install `@graindocs/cli` as a development dependency and use `grain` from a package script.

The package manager installs a matching native binary through optional dependencies. Keep optional dependencies enabled. Supported systems are Linux, macOS and Windows on x64 and ARM64. The executable needs no Rust build tools to start. Individual extractors still require their [language tools](https://github.com/suneettipirneni/grain#user-content-getting-started).

## Start a project

```sh
npx grain init
npx grain --show-config
npx grain
```

Run these commands after installing the CLI locally and building your package. Initialization creates `grain.json` and links the bundled editor schema. `--show-config` prints resolved paths without loading inputs. The last command generates public artifacts in `dist/api`. Serve this directory to a Grain client.

Use `grain init --source catalog.py` for one Python file or `grain init --model catalog.api.json` for a saved model. Run `grain init --help` for language overrides and `grain init --print` to preview without writing. See the [configuration guide](https://github.com/suneettipirneni/grain/blob/main/docs/configuration.md).

## Inspect generated declarations

Start with the package list. Select a package by name or copy its exact coordinate when several versions are present. For the [sample catalog](https://github.com/suneettipirneni/grain/blob/main/examples/fumadocs/catalog.api.json), try these commands after generating fragments.

```sh
grain inspect
grain inspect --package @example/catalog
grain inspect --symbol Book.title
grain inspect --symbol findBook --overload 2 --json
```

The default input is `dist/api`. Pass a different fragment directory or a model file as the first argument, for example `grain inspect catalog.api.json --symbol findBook`. Omit `--overload` to see all matching signatures. With `--json`, the result is an array of coordinates or export records. Copy a record’s `package`, `path` and optional `overload` into a client lookup. Only linked targets present in the dataset are shown. The default release filter is public. Use `--minimum beta` to include beta declarations if the input contains them.

## Generate TypeScript autocomplete

```sh
grain typegen dist/api -o src/grain.gen.ts
grain typegen dist/api -o src/grain.gen.ts --check
```

Omitting the arguments reads `dist/api` and writes `grain.gen.ts`. A saved model also works as the input. The catalog contains public linked exports. Unique package names resolve to exact coordinates. The generated module exports `catalog` for `bindCatalog` and `createApiHooks`. Add `"types": "src/grain.gen.ts"` to your project’s `outputs` to regenerate it on every build. Check a committed file against fresh inputs with `--check` before regeneration.
