# Graindoc feature conformance

The catalog in `features.mjs` gives stable IDs to individual behaviors. The `api-extractor` profile tracks documented Microsoft API Extractor capabilities, including its documentation companion. The `graindoc` profile covers the Rust adapter, package manager resolution, the portable consumer packages, and cross-language behavior.

Install the WASI target for compiler parity. Turbo builds the browser package before the suite. For direct runs, build it first with `pnpm --filter @graindoc/wasm build`.

```sh
rustup target add wasm32-wasip1
pnpm conformance
pnpm conformance -- --profile api-extractor
pnpm conformance -- --list
pnpm conformance -- --feature cli-inspect --feature react-path-query
node packages/conformance/suite.mjs --json --minimum 90
```

Use `--list` to discover feature IDs. Repeat `--feature` to rerun specific failures. The suite rejects unknown IDs and IDs outside the selected profile. Text output shows each check as it finishes. JSON output remains a single document.

Build the workspace before running the Node command directly. The suite uses `target/debug/grain` and tsrs by default, with the workspace’s pinned TypeScript compiler for explicit bridge checks. Set `GRAIN_BIN` for a different binary or `GRAIN_TYPESCRIPT` for a different compatible TypeScript compiler installation. The Sphinx check uses Python 3.9 or later and the bundled HTML fixture defined in the check.

| Status | Evidence |
| --- | --- |
| Verified | The feature’s executable check passed against the current build. |
| Failed | The check ran and encountered an assertion or setup error. |
| Unverified | The catalog includes the feature and it has no executable check. |

The percentage is verified entries divided by all selected entries. Entries count equally. Coverage measures the catalog’s fixture behavior. To add a feature, add its catalog entry and a check under the matching domain in `checks/`. Include both successful behavior and failure cases when they express the feature contract.

The suite exits nonzero when an attached check fails or when the score is lower than `--minimum`. Use `--json` for stable IDs, results, and percentages in CI.
