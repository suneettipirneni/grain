# Bookshop

For the [downloadable example](https://handbook.graindoc.dev/polyglot), start in the quickstart project root with Node 24, Python 3.9+, pnpm 11.25.0 and a stable Rust toolchain. Unpack the bookshop under `examples`.

```sh
pnpm add --save-dev @graindoc/cli typescript@7.1.1-rc
export PATH="$PWD/node_modules/.bin:$PATH"
rustup toolchain install nightly-2026-08-21 --profile minimal
pnpm --dir examples/polyglot install --frozen-lockfile
node examples/polyglot/release.mts
```

Open `reference/index.md` inside the printed snapshot directory. The [release exercise](https://handbook.graindoc.dev/releases) shows how to check links before and after a version change.

## Develop inside Graindoc

From the Graindoc checkout, install the root dependencies with pnpm 11.25.0 and Node 24. Use a Rust 2024 toolchain with rustup, the pinned nightly, and Python 3.9+.

```sh
pnpm install --frozen-lockfile
rustup toolchain install nightly-2026-08-21 --profile minimal
pnpm --dir examples/polyglot install --frozen-lockfile
(cd examples/polyglot && cargo run --locked -p grain-cli)
node examples/polyglot/check.mts
```

Open `.grain/reference/index.md` inside the example. Follow display → normalize_title → title_length → Book. Change the version in `packages/catalog/package.json`, rerun the last two commands and check the target coordinate. The TypeScript packages use a nested pnpm workspace with a workspace dependency. The Rust crate uses the web app's resolution scope. Python and the web app use exact documentation links.

With the local CLI on PATH, run `graindoc --list` in the checkout’s `examples` directory to see both projects. Run `graindoc` there to rebuild the reader and bookshop together, or `graindoc --filter polyglot` to rebuild just the bookshop.

For continuous delivery, put the Graindoc binary on PATH and run `node examples/polyglot/release.mts` on Node 24. The script writes and verifies a fresh snapshot on every run, then prints its path. Publish only its `reference/` or `api/` directory, or use `api/model.json` as the input to Fumadocs. Keep the previous deployment until you have verified the new one.
