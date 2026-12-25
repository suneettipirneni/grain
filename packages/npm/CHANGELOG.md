# @graindoc/npm

## 0.5.0

- Add `@graindoc/npm/store` with automatic SQLite storage for Node and browser workers and an on-demand `store.typeView()` method. Look up saved releases offline, read them with package helpers and retry a simplified import while existing readers keep their original revision.
- Update @graindoc/wasm to 0.4.0.

## 0.4.1

- Update @graindoc/aql to 0.3.1.
- Update @graindoc/crawler to 1.3.1.
- Update @graindoc/model to 0.3.0.
- Update @graindoc/wasm to 0.3.1.

## 0.4.0

- Export resolveNpmRelease to resolve a tag using registry metadata. Exact versions require no network request.

## 0.3.0

- Pass an npm package specifier directly to `extract("discord.js@14.28.1")`. The existing `npm:` prefix remains supported.

## 0.2.1

- Add `extract(input)` to the WASM package for linked models without TypeScript compiler diagnostics or Markdown rendering. Existing `generate(input)` behavior is unchanged.
  
  Use this mode for npm extraction to avoid browser stack exhaustion and preserve overloads and signature links in large packages such as discord.js. Re-extract previously simplified snapshots to recover missing declarations.
- Update @graindoc/wasm to 0.3.0.

## 0.2.0

- Extract npm declarations explicitly into the portable API model. Save models in SQLite from Node or a browser worker and query stored releases using typed nested selections. Pin releases in named snapshots, validate guide references with grain-check, and reuse server selections with a request-scoped React Suspense session. Existing database and reader entry points remain available.

## 0.1.0

- Query npm packages, exports, declarations and members through AQL in Node or a browser worker. Save releases in an existing SQLite database for offline queries.
