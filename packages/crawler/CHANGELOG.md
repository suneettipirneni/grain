# @graindoc/crawler

## 2.0.0

- Load declaration articles, linked targets and member previews through AQL. Server loaders can call `npmPackage(spec).getArticle(path)` or use `packageReader(db, spec)` from `@graindoc/client/helpers`. Use `packageView(index)` for local navigation. Browser imports, retries and worker shutdown are managed by `createNpmWorker`. Use `session.retry(query)` to retry a failed selection.
  
  This removes fragment generation and parsing, chunk readers, native fragment indexes, reference packs and incremental manifest publishing. Replace `outputs.fragments` with `outputs.model` pointing at a JSON file. Pass that file to inspect and typegen. Regenerate saved databases from the model and replace pack plugins with a database import. For static hosting serve `model.json` and republish the full model using the matching client and server. Replace route, overview and prefetch helpers with `openPackage`, `openDeclaration` or the corresponding React hooks. The API model format stays at version 1.
- Update @graindoc/aql to 0.3.2.
- Update @graindoc/model to 1.0.0.

## 1.3.1

- Update @graindoc/aql to 0.3.1.
- Update @graindoc/model to 0.3.0.

## 1.3.0

- Query hosted SQLite releases through AQL. Render from package, export and declaration rows, filter text columns with `inArray`, and reuse the selected declaration when rendering a reference page. Existing SQLite release data is indexed on first access.
- Update @graindoc/aql to 0.3.0.

## 1.2.0

- Query Symbol, Declaration and Export as separate tables. Join overloads, merged declarations and public aliases using symbolId. Rebuild existing SQLite snapshots with writeSQLite to enable the new tables.
- Update @graindoc/aql to 0.2.0.

## 1.1.0

- Use createDatabase from @graindoc/crawler/aql to query a lazy catalog across package releases. Package predicates narrow discovery and batches share opened indexes.

## 1.0.0

- Run AQL queries through a client-owned connection. Import connect, select and typed columns from @graindoc/crawler/aql. Replace the preview query.run(view) with db.attach(view) followed by await db.all(query). Use db.get(query) for one row and db.close() when finished.
- Compare package versions or relate declarations with typed AQL innerJoin and leftJoin queries. Join on indexed columns, including paths and overloads. Eligible queries on one SQLite snapshot run as a single prepared SQL join. AQL handles cross-source joins for packs, remote packages and separate snapshots.
- Execute AQL filters, ordering and limits directly in JavaScript. Remove the Wasm build, runtime and per-field callbacks from the crawler package. The public query and connection APIs are unchanged.
- Publish the typed AQL language independently. Import queries, columns, joins and plan types from @graindoc/aql. Connections and storage remain in @graindoc/crawler, whose existing AQL entry re-exports the same language.
- Select entire package, symbol and member collections with select(collection) or select().from(collection). Project named columns from declaration types and existing queries with inferred aliases, optional fields and narrowed declaration kinds.
- Query attached packages by name, version, language, ecosystem or alias before descending to their symbols and members. Add optional read-only SQLite snapshots for Node through @graindoc/crawler/aql/sqlite. Existing AQL connections can mix SQLite, in-memory and remote sources.
- Use select(Package) to query package metadata or select(Module), select(Method) and other named selectors to read complete declarations. Scope a declaration query to selected packages or members. Each declaration includes its owning package and a narrowed kind in TypeScript.
- Expose lazy symbol trees for full and fragmented models. Walk parents, children and base classes without React.
- Compile AQL symbol queries to prepared SQLite statements by default for SQLite snapshots. Use openSQLite(path, { engine: "js" }) for the previous executor. New snapshots include query planner statistics and a kind/name index. Packs and remote views continue to use JavaScript.
  
  Use the symbol ID index for exact matches, including reference page and member queries.
- Use Grain AQL (API Query Language) to declare reusable symbol queries with membersOf, where, orderBy, limit and select, then run them against local or remote package views. Open in-memory packs synchronously with lazy decoding by default or eager decoding for bulk reads.
  
  Replace node.load() with node.declaration on full models and in-memory indexes, or await view.symbol(node.id) for remote fragments. The reference server entry requires node:zlib.
- Open an indexed package with a chunk reader, or use openReference and view.resolve to read a pack from a server loader. Share the React primitives across SSR hosts without installing TanStack Router. Links use anchors by default and accept a host link or a local render prop. Existing Start sites should wrap their shell with docs.Navigation to retain client routing.
  
  Use adapter.open to query a request-local package view in server functions. Return a description with the loader data to include it in the rendered page head.

## 0.3.1

- Publish the Graindoc SDK, framework adapters and CLI under `@graindoc`. Replace `@graindocs/` in dependencies and imports with `@graindoc/` and refresh your lockfile. Older releases remain available under the previous scope.
- Update @graindoc/model to 0.2.1.

## 0.3.0

- Add adaptive parsing to the optional native crawler. Index entry points and member relationships for faster repeated navigation in both JavaScript and Rust.

## 0.2.0

- Add `grain registry --format registry-cache` and `write_registry_cache` for local registry servers. Decode compact entry-point tables, look up members with `membersOf`, and optionally read private caches through the Rust addon using `@graindocs/crawler/native`. The CLI also supports `--public-tarball` for eligible pinned npm releases.
- Update @graindocs/model to 0.2.0.

## 0.1.0

- Initial public release of Grain, a toolkit for extracting, linking, and serving API documentation across Rust, TypeScript, and Python.
