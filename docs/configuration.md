# Project configuration

Run `grain run --config grain.json` to extract packages, link their references, and write the configured artifacts. Supply `--update` when approving changes to API reports.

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

Grain detects npm or pnpm from the nearest `packageManager` declaration or workspace files. It asks that manager for the workspace package list and the locked dependency graph. For a checkout with conflicting manager files, set `"manager": "npm"` or `"manager": "pnpm"` and point `root` at the workspace. Package discovery and resolution use the lockfile. TypeScript reads the declaration files and dependencies from the built workspace.

By default Grain visits public members with declarations. Set `packages` to select exact workspace names, `exclude` to omit names, or `include_private` to visit private typed members. Explicit package selections can include private packages. A missing advertised declaration fails the run with its file path. Set `skip_missing` to log and skip those packages. Set `typescript` to share an explicit compiler location and `offline` to request offline resolution.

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

A Rust input uses `"language": "rust"`, a Cargo manifest, and optional `package`, `toolchain`, `features`, and `offline` properties. For Rust, omit `rollups`.

An external extractor uses `"language": "extension"` with `command` and optional `args`, `root`, and `options`. Use `outputs.graph` to save the dependency graph used for linking. See the [extension protocol and example](extensions.md).

Use `doc_parsers` to add JavaScript modules or Rust parser executables before linking and output. You can run them on new extractions or on existing files in `models`. See [custom documentation parsers](doc-parsers.md).

Message settings are grouped by `compiler`, `extractor`, and `documentation`. Each group can set `default` and override specific `codes`. The levels are `off`, `info`, `warning`, and `error`. The `report` flag controls whether a diagnostic appears in a review report.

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

Destinations can be HTTP(S) URLs, root-relative paths, or `#anchors`. Grain records them as `reference.link_url` in full and fragmented models. The original `reference.target` remains available for navigation and crawling. Markdown rendering and the React hooks use `link_url` as the configured destination. TypeScript and Rust extractions record primitive type occurrences, so the same rules apply to those tokens in signature excerpts. Re-extract older models to add those occurrences.

To apply site-specific rules while rendering an existing model, pass `createSymbolLinkResolver` from `@graindocs/model` to React's `hrefFor` option. Supply the origin context when rules depend on its language or package.

```js
const hrefFor = createSymbolLinkResolver(config.symbol_links, {
  language: pkg.language,
  package: pkg.id,
});
```
