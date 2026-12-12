# Working on Grain

## Adding a feature

1. Find the module that owns the behavior. Rust extractors, linking and the CLI live in `crates/`. JavaScript consumers live in `packages/`. The registry website lives in `apps/registry-docs/`.
2. Add a regression test or fixture that exercises the public behavior. For a new conformance behavior, add a stable ID in `packages/conformance/features.mjs` and an executable check under `packages/conformance/checks/`. Cover relevant failure cases.
3. Keep the public contract consistent. When changing the serialized API model, check `crates/model`, the schemas, parser and declarations in `packages/model`, and [the format guide](docs/format.md). Update affected consumers and examples. Treat the model format version separately from package versions.
4. Update the relevant user documentation and include a changeset for each user-facing change to a published module.

Use Node 24, the pnpm version in `package.json`, and Rust with edition 2024 support. Run `pnpm install --frozen-lockfile` from the root. See [Getting started](README.md#getting-started) for language toolchains.

## Indicating versions in a PR

Use Conventional Commits for each commit and the PR title. Write `type(scope): description` with a lower-case verb. For a publishable change, scope it to the exact name in `Cargo.toml` or `package.json`. CI runs commitlint on the title and commit range.

- Before committing, run `pnpm release:note -m 'feat(grain-core): expand nested aliases'`. After committing, use `pnpm release:note` for HEAD or `pnpm release:note <sha>` for a specific commit. Choose one method per change.
- `feat` recommends minor. `fix`, `perf` and `revert` recommend patch. A `!` before the colon or a `BREAKING CHANGE:` footer recommends major. Include migration guidance. Other types such as `docs` and `chore` normally skip releases.
- Review the generated Markdown and commit it with the PR. Only changesets drive publishing. Use a general scope like `release` for tooling. When a PR spans several modules, edit the note or write one manually with the bump each module needs.

For a manual note, create a uniquely named `.changeset/<short-description>.md` file. Quote scoped npm names and describe the observable change in the body. Split unrelated changes into separate files.

```md
---
"grain-core": minor
"grain-cli": minor
"@graindocs/react": patch
---

Add an option to expand nested type aliases in signatures. Preserve links to generic parameters when rendering those signatures in React.
```

| Bump | Use when | Example from 0.1.0 |
| --- | --- | --- |
| `patch` | Fix existing behavior without breaking callers | 0.1.1 |
| `minor` | Add a backward-compatible feature, flag or API | 0.2.0 |
| `major` | Break an existing contract, including before 1.0. Explain how to migrate. | 1.0.0 |
| `none` | Publish a new module at its manifest version before it has a changelog | 0.1.0 |

- Omit the changeset for docs-only work, tests, internal refactors without user-visible effects, or changes limited to private packages, apps and fixtures. Keep other contributors' pending notes intact.
- The largest requested bump wins per module. The planner patches consumers whose caret ranges become incompatible. Explicitly list a consumer if it needs a newer minimum dependency within its existing range.
- `grain-cli` and `@graindocs/cli` share a version. List either one for a CLI change. A change to an embedded Rust crate triggers a patch rebuild automatically. Request a larger CLI bump if its public behavior warrants one. The six platform packages are generated automatically.
- `grain-server` serves artifacts through Axum. `@graindocs/server` serves them through JavaScript Fetch handlers. Version each independently. Changes to `packages/model/src/typescript.mjs` also ship inside `grain-core`, so consider both packages.

## Before opening a PR

- Run the relevant checks, such as `cargo test --locked -p grain-core`, `pnpm --filter @graindocs/client test`, or `pnpm --filter @grain/registry-docs typecheck`. For cross-language changes run `pnpm conformance`. For release tooling run `node --test scripts/release/*.test.mjs`.
- Run `pnpm release:plan` to inspect the merged plan without changing files. Check all affected packages, including automatic bumps. In the PR description, report the intended version changes, checks run and any gaps.
- Commit the changeset alongside the feature. Leave version bumps, generated changelogs, tags and publishing to [the release workflow](.github/workflows/release.yml) on `main`. Running `pnpm release:version` consumes pending notes and edits manifests. Use a disposable checkout to test it.

See the [release guide](.changeset/README.md) for initial publication, trusted publishing and retries.
