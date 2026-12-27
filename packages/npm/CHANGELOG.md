# @graindoc/npm

## 1.0.0

- Load declaration articles, linked targets and member previews through AQL. Server loaders can call `npmPackage(spec).getArticle(path)` or use `packageReader(db, spec)` from `@graindoc/client/helpers`. Use `packageView(index)` for local navigation. Browser imports, retries and worker shutdown are managed by `createNpmWorker`. Use `session.retry(query)` to retry a failed selection.
  
  This removes fragment generation and parsing, chunk readers, native fragment indexes, reference packs and incremental manifest publishing. Replace `outputs.fragments` with `outputs.model` pointing at a JSON file. Pass that file to inspect and typegen. Regenerate saved databases from the model and replace pack plugins with a database import. For static hosting serve `model.json` and republish the full model using the matching client and server. Replace route, overview and prefetch helpers with `openPackage`, `openDeclaration` or the corresponding React hooks. The API model format stays at version 1.
- Update @graindoc/aql to 0.3.2.
- Update @graindoc/client to 1.0.0.
- Update @graindoc/crawler to 2.0.0.
- Update @graindoc/model to 1.0.0.
- Update @graindoc/wasm to 0.4.1.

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
