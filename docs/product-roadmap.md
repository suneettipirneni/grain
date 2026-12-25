# Grain product roadmap

**Ship one queryable record of a library release.** Give the maintainer control over when code is downloaded, what is stored and which fields leave the database. A reader should be able to follow an API from a guide into a signature, expand its types and check the right version without hitting a registry.

The primary customer is a library team with a custom documentation site and release pipeline. The first adoption test is discord.js. The second is a workspace that publishes multiple languages. The playground is a working reference application and a place to inspect the API before choosing a framework.

## The contract

1. The maintainer explicitly runs extraction or supplies a portable Grain model. A mutable tag resolves here. Capture the resolved release and declaration provider.
2. The maintainer explicitly saves the model. One SQLite file can hold unrelated packages, existing application tables and named snapshots. Pins retain rows. They never copy declaration bodies.
3. AQL is the read surface. The same database object exposes ordinary relational AQL and nested TypeScript selections. A local read cannot download an unknown package or change the stored release.
4. The application selects fields and owns rendering, empty states, ambiguous names and links. A browser worker computes type views on demand through the WASM package. A view never mutates source signatures.
5. A guide check reuses the same public path and binding semantics. Release review decides what a change means.

## Milestones and decisions

Stages describe dependency order. They are not calendar estimates or published versions. “Implemented” refers to this checkout.

| Stage | Accountable area | Available in this checkout | Evidence required to advance |
| --- | --- | --- | --- |
| 1. Local database | npm, model, client | Explicit extraction, model validation, additive SQLite tables, atomic multi-package saves, pins, nested and relational AQL | Reopen offline, reject conflicting writes, preserve the host transaction and pass the TypeScript and Rust fixture |
| 2. Browser explorer | playground, client, WASM | Local extraction worker, review before save, SQLite persisted in IndexedDB, package search, AQL editor, type views and SQLite download | Offline reload, expansion, simplification, restore original, pin protection and browser-to-Node file checks |
| 3. Application integration | client, React, docs | Request sessions, Suspense, hydration, registered read-only Fetch operations, route example and handbook | Compare a production route with the existing discord.js site before replacing its loader |
| 4. Release checks | CLI, docs | grain-check reports unresolved literal guide links with source lines and optional baseline status | Cover a real candidate and publication baseline in CI. Add syntax-aware MDX scanning before claiming complete guide coverage |
| 5. Stable rollout | maintainers of affected packages | Compatibility entry points retained, changesets supplied | Review API and migration, test upgrade and rollback against real data, publish via the release workflow and verify a registry install in the consumer |

### First production migration

Use the existing discord.js package route. Store an exact release in the build job. Keep its public URL stable. Preload only the requested export and hydrate the same statement in React. Fetch child names and kinds on expansion. Register public reads at the server boundary when the browser should not download the whole artifact. Keep npm import separate from a visitor request.

Require these results before switching traffic.

| Fixture | Expected behavior |
| --- | --- |
| Client.login | One binding, a signature, optional token and return type. Authored prose is visibly separate from a missing package summary. |
| Client.on | Two bindings, three declarations. The UI preserves the choice in navigation. |
| Client.fetchStickerPacks | One binding with two overloads. |
| Client.signIn | Missing public export. The route returns 404 without registry traffic. |
| discord-api-types at ./v10 | APIUser expands from stored rows offline and Original restores the source text. |
| Mixed linked model | The Rust Public alias resolves to Inner and the npm make overloads remain distinct. |

Compare cold and warm runs with shared caches enabled and disabled. Measure the first usable declaration, serialized selection bytes, browser memory and SQLite work independently. Selecting signature text projects a JSON path in SQLite. This alone does not establish how many storage pages SQLite reads. A small response is insufficient evidence of low I/O.

### Production hardening, in order

- **Storage identity.** Keep exact coordinate, entry and normalized conditions separate. The implementation rejects different content under the same identity. Before sharing mutable builds, add a revision dimension with source, provider and extractor fingerprints. Preserve existing snapshot references during upgrades.
- **Scale.** Profile discord-api-types, multiple releases and concurrent tabs. The browser currently persists whole SQLite images. Verify quota handling and memory before replacing it with a paged backend. Add stable cursors for large branches and avoid materializing a complete search index on first lookup.
- **Delivery.** Retain static public artifacts. For private data use host-authorized, registered operations. Verify per-request isolation, permissions and snapshot invalidation before sharing result caches. Keep the public playground free of a query service.
- **Type fidelity.** Keep syntax rendering shared with the native CLI. Grow the corpus for aliases, intersections, inherited members, conditional exports, Unicode and cycles. Support additional language-specific displays without forcing other languages through the TypeScript formatter.
- **Authoring.** Add a Python overload fixture, cross-package version switching and structured MDX references. Compare missing, ambiguous, newly hidden and changed signatures. Require a human decision for compatibility or rename claims.

### Compatibility and rollback

Keep createNpmDatabase, saveNpmPackages, openNpmDatabase, existing clients and hooks available during migration. The new SQLite tables use a separate namespace. No legacy database is modified on its own. Migrate from the original model or explicitly extract again, verify representative queries, then switch consumers. Retain the previous release and its route until the candidate passes. A named pin is a retention policy, not an external backup.

### Out of scope for this release

A hosted database service, a GraphQL endpoint, a general site generator, theme configuration in AQL, arbitrary JavaScript execution in the editor and automatic downloads on a missing path. Reconsider these only after maintainers demonstrate a workflow the existing data layer cannot support.
