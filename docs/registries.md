# Generate docs from a package registry

`graindoc registry` takes a package name and writes the same API model as local extraction. Pass `--format markdown` or `--format yaml` for reference pages, or `--format report` for API review. Use `--output` to select an output file or directory.

Use `--format fragments` for HTTP hosting or `--format local-fragments` for a local crawler. The registry site uses a private `--format registry-cache` layout with a single compact index in each package's `meta` file. Its version 2 encoding stores repeated entry points once and refers to them by ordinal. It requires a matching crawler. Use the public fragment formats for publishing.

## npm

```sh
graindoc registry npm 'zod@4.1.12' -o zod.api.json
graindoc registry npm 'discord-api-types@0.38.62' --registry https://registry.npmjs.org/ --public-tarball -o discord.api.json
graindoc registry npm 'zod@4.1.12' --subpath ./v4 --format markdown -o zod-docs
graindoc registry npm 'lodash@4.17.21' -o lodash.api.json
graindoc registry npm 'lodash@4.17.21' --types-package '@types/lodash@4.17.28'
graindoc registry npm '@scope/package@next' --registry https://npm.example.com --npmrc ~/.npmrc
```

npm selects the exact published version from the name, range, or dist-tag. Graindoc installs the package and its dependencies in a temporary directory with lifecycle scripts disabled. It reads the package’s published TypeScript declarations using Node’s import or require conditions. Use `--mode import` or `--mode require` when the package exposes both, and `--subpath` to document a secondary export.

Set `GRAIN_NPM_INSTALLER=pnpm` with pnpm 11 on PATH to install an exact version from `--registry https://registry.npmjs.org/` using a separate workspace, hard links and disabled lifecycle scripts. Graindoc reads the pnpm dependency graph from its lockfile. Keep the store on the same filesystem as the temporary directory. The registry website enables this for all npm installs. Companion declarations use the same pnpm workspace, including when selected with `--types-package`. Offline installs require a populated pnpm store and metadata cache. Ranges, dist-tags and custom npm configuration still use npm in the standalone CLI. The public tarball shortcut takes precedence.

For an exact public npm release on Unix, `--public-tarball` can skip npm installation when the package provides declarations and needs no dependency resolution. Explicitly select `--registry https://registry.npmjs.org/`. Graindoc uses curl to download the canonical archive, verifies npm’s SHA-512 integrity value before unpacking, and checks the package identity and dependency fields again in the extracted manifest. A digest mismatch fails generation. The direct path accepts at most 16 MiB compressed, 64 MiB decoded and 8,192 regular files.

The default CLI path still uses npm. Direct downloads do not populate either installer’s offline cache. A host that has already fetched trusted version metadata can use `--public-tarball=/path/to/version.json` to reuse that registry response. The file supplies the integrity digest, so only use metadata obtained from the public registry for that version.

By default, the model also includes built declaration subpaths and conditional entry points advertised in the installed declaration provider’s `exports` map. When `--subpath` is supplied, its original import path is retained in the model. For packages with their own declarations, `extensions.registry.entry_points` lists installed declaration targets discovered from the manifest, including wildcard expansions and their conditions. These are navigation hints. Only the requested subpath is compiled. Use the entry path and export path when linking across independently scoped models, since a name collision in another module can change symbol ID suffixes.

Graindoc uses tsrs by default without installing a separate TypeScript compiler. The optional Node bridge uses a local compiler when available or installs the pinned TypeScript 7.1 release separately. Pass `--typescript /path/to/node_modules/typescript` to choose a trusted compiler installation. If the package lacks bundled declarations for the entry, Graindoc looks for an `@types` package with the same major and minor version. If that release is missing, Graindoc tries the same major and then the latest published typings. A fallback can describe a different API version. Use `--types-package` to select the declaration provider or pin a different release. The model retains the runtime package as its identity and records the exact companion under `extensions.registry.declarations`. `--offline` reads the npm cache.

## crates.io

```sh
graindoc registry cargo semver
graindoc registry cargo itoa@1.0.18 --format markdown -o itoa-docs
graindoc registry cargo semver --target x86_64-unknown-linux-gnu -o semver.api.json
```

Graindoc reads hosted rustdoc JSON from docs.rs in a compatible schema version. This uses the target and features of the hosted documentation build and requires `curl`. The package name without a version selects the latest documented release.

Use `--build` for crates with no compatible hosted artifact. This uses Cargo to fetch the release and runs rustdoc locally with the matching nightly toolchain. Cargo can run the package’s build scripts and proc macros during this operation. Use `--offline --build` when the crate and its dependencies are already in the Cargo cache.

## Python and PyPI

```sh
graindoc registry pip 'httpx==0.29.0' -o httpx.api.json
graindoc registry pypi types-requests --format markdown -o requests-stubs
graindoc extract-python ./src --name example --version 1.0 -o example.api.json
graindoc extract-python ./dist/example-1.0-py3-none-any.whl --name example --version 1.0
```

`pip` and `pypi` select the same adapter. Omit the version to use the current release, or pin one with `==` or `@`. The adapter uses curl to read [PyPI release metadata](https://docs.pypi.org/api/json/), prefers a non-yanked universal wheel, and verifies the SHA-256 digest before reading the archive. It skips wheels larger than 64 MiB and source files larger than 2 MiB, with a 32 MiB combined source limit per wheel. It never installs, imports, or builds the project.

The extractor uses `python3` in isolated mode with the standard library. Set `GRAIN_PYTHON` to choose another interpreter. Use Python 3.9 or newer, 3.12+ for inline type parameters and `type` declarations, and 3.13+ for type parameter defaults. Files with syntax the interpreter cannot parse are skipped.

Graindoc prefers `.pyi` declarations and keeps matching implementation docstrings. It reads inline annotations, overloads, type aliases, generic bounds, class bases, and annotated fields. It follows local re-exports, including literal `__all__` lists. Standalone stub distributions such as `types-requests` are browsable under their own names. Inspect an offline source tree or wheel using `extract-python`, or declare a [Python input](configuration.md#python) in `graindoc.json`.

This is static extraction. Dynamic exports and native extensions without stubs may be absent. Graindoc does not infer unannotated types or resolve an environment's installed Python dependencies from a wheel.

## Link package models

Use `--graph dependencies.json` when generating a hosted package model. Pass that graph and additional package models to `graindoc link` to resolve cross-package type and documentation references. npm contributes its locked resolution. Hosted rustdoc contributes exact external package versions where docs.rs records them.
