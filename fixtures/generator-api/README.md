# Mixed-language generator fixture

Two authored guides plus real TypeScript and Rust extraction exercise linked signatures, Unicode offsets, overloads, aliases, inherited members, trait implementations, private/hidden filtering, source links, and bidirectional guide links.

From the repository root:

```sh
target/debug/grain run --config fixtures/generator-api/extract.json
target/debug/grain build --config fixtures/generator-api/grain.json
target/debug/grain build --config fixtures/generator-api/imported.json
```

`model.json` and `graph.json` are checked-in compiler outputs for offline, compiler-free publishing and parity checks. Regenerate after changing either source fixture. The snapshot uses the workspace TypeScript `7.1.1-rc` compiler and Rust `nightly-2026-08-21`. Rust's automatic and blanket implementations intentionally remain represented. The nested Rust workspace and lockfile keep extraction isolated. Source URL templates point to illustrative `example.com` destinations.

Run `node packages/conformance/suite.mjs --profile generator` for live extraction and preview recovery checks, and `node packages/conformance/browser-api.mjs` for static-export browser checks.
