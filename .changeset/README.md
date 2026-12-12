# Releasing Grain

## From a Conventional Commit

Use Conventional Commits for both the PR title and commits. The scope identifies a public crate or npm package. To draft a changeset before committing, reuse the message in both commands.

```sh
message='fix(@graindocs/server): preserve query strings on redirects'
pnpm release:note -m "$message"
pnpm release:plan
# Review and stage the feature, tests and generated Markdown.
git commit -m "$message"
```

For an existing commit, run `pnpm release:note` (HEAD) or `pnpm release:note <sha>`. Commit the resulting file in the same PR. For multiple modules with the same change, use comma-separated scopes such as `feat(grain-core,grain-cli): expand aliases`.

The Conventional Changelog preset recommends minor for `feat` and patch for `fix`, `perf` or `revert`. A breaking header like `feat(grain-cli)!: remove the legacy flag` or a `BREAKING CHANGE:` footer selects major even before 1.0. Include migration steps in the footer or add them to the draft. Ordinary docs, tests, chores and internal refactors produce no note. CI checks titles and commits with commitlint. To check locally, run `pnpm exec commitlint --from origin/main --to HEAD`.

## Review or write a changeset

Only the committed Markdown determines releases. Edit the recommendation or add a file manually for different bumps, a general commit scope or an initial release. Include a uniquely named Markdown file under `.changeset/` in each PR with user-facing changes. For example, `.changeset/linked-signatures.md` might contain the following.

```md
---
"grain-core": minor
"grain-cli": patch
"@graindocs/react": patch
---

Preserve links to generic parameters when expanding a TypeScript signature.
```

Use `patch` for fixes, `minor` for features and `major` for breaking changes. Use `none` only to publish a new module at its manifest version before it has a changelog. The initial changeset publishes 13 crates and seven npm modules at 0.1.0. Private packages, fixtures and examples are excluded. Documentation-only and internal changes can omit a changeset.

Run `pnpm release:plan` to preview the combined changes. The planner uses the Changesets Markdown parser for both ecosystems. The highest requested bump wins for each module. If a new dependency version falls outside a consumer's caret range, the consumer gets at least a patch release. List a library explicitly when it needs a new minimum compatible dependency. Changes to `packages/model/src/typescript.mjs` also affect `grain-core`, which embeds that file.

## Native CLI

A change to `grain-cli`, `@graindocs/cli` or a crate compiled into the executable releases both CLIs at the same version. A dependency-only rebuild gets a patch bump. `grain-server` is an independent Axum library. The Fetch adapters in `@graindocs/server` serve generated artifacts without native code.

The workflow builds the locked Rust workspace on x64 and ARM64 hosts for Linux (static musl), macOS and Windows (MSVC). Each host runs its executable through the npm launcher. The `grain-cli` GitHub Release includes six archives and `SHA256SUMS`. Windows downloads use ZIP. Linux and macOS downloads use tar.gz.

The release job generates six OS- and CPU-specific npm packages, each containing its executable and license. For example, `@graindocs/cli-darwin-arm64` contains the Apple silicon build. These packages share the launcher's changelog and GitHub Release. The workflow publishes them first and pins all six as optional dependencies in the published launcher. Keep optional dependencies enabled. To retry an incomplete npm upload, the workflow reuses the checksummed binaries from the original Cargo CLI release.

## One-time setup

1. Create or obtain publish access to the `@graindocs` npm organization. Add an Actions repository secret named `NPM_TOKEN` with public package publishing rights for this scope, including new packages and noninteractive publishing. The workflow requests npm provenance.
2. Add `CARGO_REGISTRY_TOKEN` as an Actions repository secret with permission to create and update the Grain crates on crates.io. Use a verified crates.io account. Allow for registry rate limits when publishing many new crates.
3. Allow the workflow's `GITHUB_TOKEN` to push version commits to `main` and create tags and releases. If branch rules require a PR for every commit, configure an appropriate release identity before enabling the workflow.

## Switch npm to trusted publishing after the first release

Use a short-lived token scoped to `@graindocs` for the first release. [npm plans to retire direct publishing with 2FA-bypass tokens in January 2027](https://github.blog/changelog/2026-07-08-npm-install-time-security-and-gat-bypass2fa-deprecation/). Once the packages exist, configure [trusted publishing](https://docs.npmjs.com/trusted-publishers/) for all 13 npm packages, including the six platform packages. Use a signed-in maintainer account with a current npm CLI and run the following in Bash.

```bash
for package in cli client crawler fumadocs model react server cli-{darwin,linux,win32}-{arm64,x64}; do
  npm trust github "@graindocs/$package" --repository suneettipirneni/grain --file release.yml --allow-publish --yes || break
done
```

After verifying the relationships, set the Actions variable `NPM_TRUSTED_PUBLISHING=true`, remove the repository secret `NPM_TOKEN` and revoke the bootstrap token on npm. The release job already requests an OIDC identity. Check npm's validation deadline for each newly configured publisher before the next release. Configure any additional packages individually.

## What runs on main

The [workflow](../.github/workflows/release.yml) previews changes in PRs and verifies the archives. Only a push to `main` or a manual run on `main` can publish. The workflow checks the required secrets, commits the updated manifests, lockfile and package changelogs, and removes consumed notes. It publishes dependencies first and creates tags and GitHub Releases such as `grain-cli@0.1.1` and `@graindocs/react@0.1.1` at that commit.

To recover from an interruption, fix the failure and run **Package releases** on `main` from Actions. The next push also resumes the previous batch first. The workflow skips completed tags and checks an existing npm tarball's integrity or a crate's source commit before creating a missing release. Leave generated changelogs and tags intact. With no changesets or unfinished uploads, there is nothing to publish.

For local testing, `node --test scripts/release/*.test.mjs` exercises versioning in a temporary repository. `pnpm release:version` **edits the checkout and consumes pending notes**. Run it only in a disposable copy with Cargo dependencies cached. The normal PR workflow needs only the Markdown file.
