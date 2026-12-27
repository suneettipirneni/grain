---
"grain-core": major
"grain-cli": major
"grain-server": major
"@graindoc/model": major
"@graindoc/crawler": major
"@graindoc/client": major
"@graindoc/server": major
"@graindoc/react": major
"@graindoc/reference": major
"@graindoc/npm": major
---

Load declaration articles, linked targets and member previews through AQL. Server loaders can call `npmPackage(spec).getArticle(path)` or use `packageReader(db, spec)` from `@graindoc/client/helpers`. Use `packageView(index)` for local navigation. Browser imports, retries and worker shutdown are managed by `createNpmWorker`. Use `session.retry(query)` to retry a failed selection.

This removes fragment generation and parsing, chunk readers, native fragment indexes, reference packs and incremental manifest publishing. Replace `outputs.fragments` with `outputs.model` pointing at a JSON file. Pass that file to inspect and typegen. Regenerate saved databases from the model and replace pack plugins with a database import. For static hosting serve `model.json` and republish the full model using the matching client and server. Replace route, overview and prefetch helpers with `openPackage`, `openDeclaration` or the corresponding React hooks. The API model format stays at version 1.
