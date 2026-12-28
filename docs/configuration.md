# Project configuration

Save a `graindoc.json` file at your project root and run `graindoc` to extract packages, link their references, and write the configured artifacts. The explicit `graindoc run` command works the same way.

## Create a project

Run `graindoc init` in the project directory. It creates a new file without replacing an existing one. Use `graindoc init --print` to preview the JSON, including when a config already exists. Run `graindoc` after building your library. Serve the resulting `dist/api` directory to the [hosted client](../packages/client/README.md).

| Starting point | What to run |
| --- | --- |
| TypeScript package with declarations | `graindoc init --language typescript` |
| pnpm or npm workspace | `graindoc init --language typescript-workspace` |
| Rust library | `graindoc init --language rust` |
| Python module | `graindoc init --source src/catalog.py` |
| Existing model | `graindoc init --model api.json` |

Omit `--language` for detection from `package.json`, `pnpm-workspace.yaml`, `Cargo.toml` or `pyproject.toml`. Choose explicitly when several languages are present. For Python, Graindoc uses the project name and static version in `pyproject.toml` when available. Check the generated name and version before publishing. A standalone file uses the file stem and `0.0.0`.

### Editor completion

Initialization links a local `grain.schema.json` or the copy installed with `@graindoc/cli` in `node_modules`. Standalone users can run `graindoc schema > grain.schema.json` before initialization. To enable completions on an existing project, add `"$schema": "./grain.schema.json"` at the top level after saving the schema. Graindoc never fetches this URL. The [schema](../crates/cli/grain.schema.json) describes the authoring fields. The CLI resolves inheritance and checks project conflicts.

### Package and symbol autocomplete

Add `outputs.types` to generate a TypeScript catalog with your hosted data.

```json
{
  "models": ["catalog.api.json"],
  "outputs": {
    "model": { "path": "public/api/model.json", "minimum": "public" },
    "types": "src/grain.gen.ts"
  }
}
```

Import `catalog` from this module and pass it to [bindCatalog](../packages/client/README.md#typed-catalogs) or [createApiHooks](../packages/react/README.md#typed-hooks). The type information covers public linked exports. The emitted JavaScript contains just the package name mapping. Unique names map to exact versions. If a name appears more than once, use the full coordinate.

To generate the file separately, run `graindoc typegen public/api -o src/grain.gen.ts`. Use a saved model file in place of the directory if needed. Add `--check` to detect stale output without writing. For a committed catalog, check against fresh data before regenerating the module.

## Inspect and run

Graindoc checks the working directory first, then each parent through the nearest Git root or the filesystem root. The first `graindoc.json` wins. A malformed file stops the run. To share settings between packages, use `extends` explicitly.

| Command | Behavior |
| --- | --- |
| `graindoc` | Run the nearest project and check any API report baselines. |
| `graindoc --config configs/release.json` | Use a specific file relative to the working directory. The short flag is `-c`. |
| `graindoc --show-config` | Inspect an array of project paths and their merged configs. No extraction or output writes. |
| `graindoc --update` | Write the configured API report baselines after review. |

Use `graindoc --show-config --filter ui` to trace inherited paths or inspect which settings survived an override. Each item has `path` and `config`. The JSON includes configured parser and extension options, so check it before sharing logs. This view shows declared settings after resolution. It does not insert every default or check compiler availability.

Project flags also work after `graindoc run`. Paths inside a config resolve relative to the file that declares them, including inherited paths. For example, running `graindoc` in `packages/ui/src` with only a root config writes `./dist/api.json` under the project root.

## Move an existing site

Remove `site` from your project and any inherited configs. Replace `graindoc build` with `graindoc markdown api.json -o reference` for a saved model. For a project, add `"markdown": { "path": "reference", "minimum": "public" }` to `outputs` and run `graindoc`.

The export writes `reference/index.md` and one page per package. Keep your guides in the host project, replace Graindoc directives with links to those pages, and use your framework for HTML, search, preview and link checks. The preview commands `dev` and `check` have been retired. For a React reader, see [Vite and Hono](../examples/vite-hono/README.md).

Rust hosts that depend on `grain-site`, `grain-build` or `grain-content` should pin their current versions while migrating. These crates have left the workspace. For a custom renderer, read the [API model](format.md) directly.

## Multiple projects

Use `projects` when packages own their own outputs and API baselines. For example, put this `graindoc.json` at the repository root.

```json
{
  "projects": ["packages/*"],
  "input": { "language": "typescript", "manifest": "${projectDir}/package.json" },
  "outputs": {
    "model": { "path": "${projectDir}/dist/api.json", "minimum": "public" }
  }
}
```

In `packages/core/graindoc.json`, use `{ "extends": "../../graindoc.json" }`. In `packages/ui/graindoc.json`, add a package-specific output.

```json
{
  "extends": "../../graindoc.json",
  "outputs": { "markdown": { "path": "./dist/reference" } }
}
```

Both packages read their own `package.json` and write their own `dist/api.json`. Only UI writes Markdown. A leading `${projectDir}` in a configured path refers to the directory of the project being run, even through multiple levels of inheritance. Ordinary relative paths stay relative to the file that declares them.

| From the repository root | Result |
| --- | --- |
| `graindoc --list` | Print the selected config paths in run order without extracting or writing. |
| `graindoc` | Build core and UI independently. |
| `graindoc --filter ui` | Run only UI, just like running `graindoc` inside `packages/ui/src`. |
| `graindoc --filter packages/core --filter packages/ui` | Select both by path. Add `--update` to approve just the selected baselines. |
| `graindoc -c packages/ui/graindoc.json -c tools/sdk.json` | Run an explicit list in order, bypassing discovery. |

A config with `projects` schedules its members. Its other settings are available to members that explicitly `extend` it. The list itself is never inherited. A package can use a fully independent config, including a different language.

- Entries are paths relative to the declaring file. Specify a directory containing `graindoc.json`, a config file, or a pattern such as `packages/*/graindoc.json`. Each `*` matches one directory level. Wildcards skip hidden directories, symlinked directories, `node_modules`, `dist`, and `target`. A pattern must find at least one config.
- Graindoc expands nested lists in declaration order, sorts each pattern's matches by path, and runs each resolved file once. A filter matches a config path, its directory, or a unique short name (the parent directory for `graindoc.json`, the file stem for other configs). Filter paths are relative to the working directory.
- Graindoc checks for cycles and conflicting destinations before running the selected projects. Runs are sequential and stop on the first failure. Earlier outputs remain on disk. To produce a single linked model instead, use a [JavaScript workspace](#javascript-workspaces) or [explicit inputs](#explicit-inputs).

## JavaScript workspaces

Put this configuration at the workspace root and run it after the workspace build has emitted declarations.

```json
{
  "input": {
    "language": "typescript-workspace",
    "root": "."
  },
  "outputs": {
    "model": { "path": "./dist/api/workspace.json", "minimum": "public" },
    "graph": "./dist/api/dependencies.json",
    "markdown": { "path": "./dist/api/markdown" }
  }
}
```

Graindoc detects npm or pnpm from the nearest `packageManager` declaration or workspace files. It asks that manager for the workspace package list and the locked dependency graph. For a checkout with conflicting manager files, set `"manager": "npm"` or `"manager": "pnpm"` and point `root` at the workspace. Package discovery and resolution use the lockfile. TypeScript reads the declaration files and dependencies from the built workspace.

By default Graindoc visits public members with declarations. Set `packages` to select exact workspace names, `exclude` to omit names, or `include_private` to visit private typed members. Explicit package selections can include private packages. A missing advertised declaration fails the run with its file path. Set `skip_missing` to log and skip those packages. Set `typescript` to share an explicit compiler location and `offline` to request offline resolution.

The workspace adapter includes built declaration subpaths and conditional variants advertised by each package's `exports` map. Each entry point shares the package's symbol identities. With `skip_missing`, a missing declaration for one additional entry point can be skipped independently.

All selected models link together before output. You can write one JSON model, dependency graph, and Markdown or YAML reference directory for the workspace.

## Explicit inputs

Use the `inputs` array in place of `input` to combine TypeScript, Python, or Rust packages, a TypeScript workspace, and external extractors. For a rollup with multiple TypeScript inputs, set its `package` to a package name or an exact coordinate such as `npm:@example/ui@1.2.0`.

## Python

Set `source` to a Python file, package directory, or wheel relative to the configuration file. Supply the distribution name and version for stable symbol IDs. The [Python adapter](registries.md#python-and-pypi) reads the public declarations and type stubs using the host interpreter.

```json
{
  "input": { "language": "python", "source": "./src", "name": "my-package", "version": "1.0" },
  "outputs": { "model": { "path": "./dist/python.api.json" } }
}
```

## Individual package settings

```json
{
  "input": {
    "language": "typescript",
    "manifest": "./package.json",
    "entry": "./lib/index.d.ts",
    "entry_points": [
      { "path": "./http-only", "conditions": ["import"], "file": "./lib/http.d.mts" }
    ],
    "tsconfig": "./tsconfig.json",
    "bundle": ["@example/*"]
  },
  "graphs": ["./.grain/npm.json"],
  "models": ["./.grain/other.api.json"],
  "messages": {
    "compiler": {
      "default": { "severity": "error", "report": false }
    },
    "extractor": {
      "codes": {
        "grain-link-forgotten-export": { "severity": "warning", "report": true }
      }
    }
  },
  "outputs": {
    "model": { "path": "./dist/package.api.json", "minimum": "public" },
    "reports": [
      { "path": "./.grain/current.api.md", "baseline": "./etc/package.api.md", "minimum": "public" }
    ],
    "rollups": [{ "path": "./dist/index.d.ts", "minimum": "public" }],
    "metadata": "./dist/grain-metadata.json",
    "tsdoc_metadata": "./dist/tsdoc-metadata.json"
  }
}
```

TypeScript bundle patterns support exact package names and a whole npm scope such as `@example/*`. The resolver graph is optional when links only reference the current package or carry an exact version. Cross-ecosystem resolution can use the `scopes` array, with entries such as `cargo:core@1.0.0=npm:web@1.0.0`.

For a single TypeScript input, `entry_points` selects declarations to compile alongside the primary `entry`. A subpath can appear more than once with distinct conditions. Declaration rollups use the primary root entry.

Use `"extends": "../grain.base.json"` to inherit another file. Child object fields merge into inherited objects. Child arrays replace inherited arrays. Set an optional field to `null` to turn it off. Paths from inherited fields stay relative to the file where they were defined.

A Rust input uses `"language": "rust"` and `manifest` pointing to the Cargo manifest. Set `package`, `toolchain`, or `target` to select a crate, compiler, or target triple. Use a `features` array or `"all_features": true`. The boolean options `no_default_features`, `unlocked`, `offline`, and `fresh` correspond to the flags on `graindoc extract`. For Rust, omit `rollups`.

An external extractor uses `"language": "extension"` with `command` and optional `args`, `root`, and `options`. Use `outputs.graph` to save the dependency graph used for linking. See the [extension protocol and example](extensions.md).

Use `doc_parsers` to add JavaScript modules or Rust parser executables before linking and output. You can run them on new extractions or on existing files in `models`. See [custom documentation parsers](doc-parsers.md).

Message settings are grouped by `compiler`, `extractor`, and `documentation`. Each group can set `default` and override specific `codes`. The levels are `off`, `info`, `warning`, and `error`. The `report` flag controls whether a diagnostic appears in a review report.

The top-level `diagnostics` map sets linker severities by code before `messages` applies. Use `null` to suppress a linker diagnostic. Set `"deny_warnings": true` at the top level to fail a project run on warnings as well as errors. Graindoc still writes the configured outputs for review. Set `"no_diagnostics": true` on an individual report to omit its diagnostic list without changing the exit status.

## Symbol link overrides

Set `symbol_links` to choose where references point in generated docs. Each rule matches a declaration ID (`target`), a case-sensitive reference `path` made of name segments, or both. Narrow a rule with `kind`, the referencing package's `language`, or a `package` selector with a name and optional ecosystem and version. When both a target and a path are present, both must match. The first matching rule wins.

```json
{
  "symbol_links": [
    { "target": "npm:@example/ui@1.2.0#Theme:interface", "url": "/guides/themes" },
    { "language": "typescript", "path": ["string"], "url": "https://developer.mozilla.org/en-US/docs/Glossary/String" }
  ]
}
```

Destinations can be HTTP(S) URLs, root-relative paths, or `#anchors`. Graindoc records them as `reference.link_url` in API models. The original `reference.target` remains available for navigation and crawling. Markdown rendering and the React hooks use `link_url` as the configured destination. TypeScript and Rust extractions record primitive type occurrences, so the same rules apply to those tokens in signature excerpts. Re-extract older models to add those occurrences.

To apply site-specific rules while rendering an existing model, pass `createSymbolLinkResolver` from `@graindoc/model` to React's `hrefFor` option. Supply the origin context when rules depend on its language or package.

```js
const hrefFor = createSymbolLinkResolver(config.symbol_links, {
  language: pkg.language,
  package: pkg.id,
});
```
