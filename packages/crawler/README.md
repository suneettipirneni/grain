# @graindoc/crawler

## Grain AQL (API Query Language)

Declare queries with [@graindoc/aql](../aql/README.md). The crawler re-exports these builders for compatibility. The client creates a connection with `connect()`. Attach a local index or remote package view, then execute reusable queries against it. The connection executes AQL directly in JavaScript over the attached sources.

```ts
import {
  connect, select, symbols as s, membersOf, eq, asc, Kind, Visibility,
} from "@graindoc/crawler/aql";

const methods = select({ name: s.name, signature: s.signature })
  .from(membersOf("Client"))
  .where(eq(s.kind, Kind.Method), eq(s.visibility, Visibility.Public))
  .orderBy(asc(s.name));

const db = connect();
db.attach(currentVersion);
db.attach(previousVersion, "previous");

try {
  const current = await db.all(methods);
  const previous = await db.all(methods, "previous");
  const first = await db.get(methods);
} finally {
  db.close();
}
```

- **Connections** own a private set of named sources and share immutable query plans. The default name is `main`. Call `db.detach(name)` before reusing a name. Closing the connection drops its references to the sources. You can still use the same sources with other connections.
- **Sources** can be synchronous indexes from `indexPackage` or asynchronous package views from `createPackageView`. Use `.from(s)` for every indexed declaration or `.from(membersOf(path, options))` for a resolved export's direct children. Missing and ambiguous owners return no rows. Pass entry point or overload options just as you would to `resolve`.
- **Predicates** use `eq` or `ne` on scalar summary columns. Conditions combine with AND. Use the `Kind`, `Visibility` and `Release` enums for categorical values. Strings still represent data like symbol names. For example, `eq(s.name, "login")` selects a method by name.
- **Ordering** uses one `asc` or `desc` expression. Ties retain source order. A nonnegative integer `limit` applies after sorting. Without ordering the scan stops once the limit is reached.
- **Results** use the keys you choose. For example, `select({ title: s.name }).from(s)` infers rows with a string `title`. Index fields alone need no declaration reads. Details such as signatures and documentation are fetched only for matching rows. Both `db.all` and `db.get` return promises. The latter returns the first row or `undefined`.

The [executor benchmark](bench/README.md) compares JS, the original Rust/Wasm bridge and two SQL transport experiments. The published crawler requires no Wasm compilation.

### Join declarations

Attach each version under its own alias. Select the input rows independently, then join on one or more indexed columns. The engine matches path segments directly, so a literal dot in an export name stays distinct from a nested member.

```ts
import { eq, Method, on, Package, select, symbols as s } from "@graindoc/aql";
import { connect } from "@graindoc/crawler/aql";

const db = connect();
db.attach(currentVersion, "current");
db.attach(previousVersion, "previous");

function methods(alias: string) {
  const pkg = select(Package).where(eq(Package.alias, alias));
  return select({ path: s.path, signature: s.signature }).from(select(Method).from(pkg));
}

const comparison = methods("current").leftJoin(methods("previous"), on(s.path), on(s.overload));
const rows = await db.all(comparison);
db.close();
```

Each row contains `left` and `right`. A left join returns `right: null` for missing matches. An inner join skips them. Use `on(Method.parent, Class.id)` for differently named keys and add `on(Package.alias)` to keep owners within the same package. The keys need not appear in the projection. Multiple keys must all match. Missing values compare equal, including two absent overload numbers.

Both inputs retain their own filters, order and limits. Duplicate matches produce one pair per match, in left order then right order. Apply `.limit(n)` to the joined statement to cap pairs, or use `db.get` for the first pair. Joins currently combine two selections.

For two symbol selections on one native SQLite snapshot with symbol keys, AQL submits one prepared SQL join. For separate snapshots, packs, package columns and remote views, the engine builds an in-memory hash index of the right input. Filter that side first when working with large packages.

### SQL-style selection

AQL uses the row types already defined by Grain. Use `select().from(collection)` for complete rows or pass an object of columns to `select` for a typed projection. You can also write `select(collection)` for complete rows.

| SQL concept | AQL equivalent |
| --- | --- |
| Tables | `packages` and `symbols` |
| Filtered views | `Module`, `Class`, `Method` and the other declaration kinds |
| Parent relationship | `membersOf("Client")` |
| Column alias | `select({ title: Module.name })` |
| Filters, ordering, limits | `where(eq(...))`, `orderBy(asc(...))`, `limit(n)` |

```ts
import { Package, Module, Method, select, eq, asc, Visibility } from "@graindoc/crawler/aql";

const sdk = select().from(Package).where(eq(Package.name, "discord.js"));
const modules = select({ title: Module.name, version: Package.version }).from(Module);
const publicMethods = select(Method)
  .from(sdk.membersOf("Client"))
  .where(eq(Method.visibility, Visibility.Public))
  .orderBy(asc(Method.name))
  .limit(10);

const rows = await db.all(select({ title: Method.name }).from(publicMethods));
// rows has type { title: string }[]
```

A query used as a source keeps its filters, ordering and limit. A new projection replaces the previous output columns in the same query plan. The example reads only the index. Selecting `publicMethods` directly includes the signatures, documentation and owning package.

Select `packages`, `symbols`, `membersOf(path)`, a scoped collection such as `sdk.symbols`, or an existing query. Bare `symbols` and `membersOf` use the default source. Named declaration views search all attached packages unless scoped explicitly.

### Select by type

Use a named selector for a full row. The same import works as a runtime selector and a TypeScript result type. Start with a connected `db` that has packages attached.

```ts
import { select, Package, Module, Method, eq } from "@graindoc/crawler/aql";

const sdk = select(Package).where(eq(Package.name, "discord.js"));
const versions: Package[] = await db.all(sdk);
const modules: Module[] = await db.all(select(Module).from(sdk));

const login = select(Method)
  .from(sdk.membersOf("Client"))
  .where(eq(Method.name, "login"));

for (const method of await db.all(login)) {
  console.log(method.package.version, method.signature.text);
}
```

`select(Package)` returns package metadata without reading declarations. `select(Module)` searches all attachments for declarations of kind `module`, including package roots. Use `select(Namespace)` for namespaces. Every `Kind` has a corresponding named selector, including `Class`, `Interface`, `TypeAlias` and `Property`.

Declaration results include the complete symbol, a narrowed `kind` and the owning `package`. Use `.from(sdk)` for a filtered package collection or `.from(sdk.membersOf("Client"))` for direct members. Only matching rows need full declarations. Keep using field projections for index-only results.

### Start with packages

`packages` is the outermost collection. Each attached version has an alias, ecosystem, name, version and language. Query that collection directly or narrow it before loading symbols. These examples assume two attached versions.

```ts
import { packages as p, symbols as s, select, eq, Kind } from "@graindoc/crawler/aql";

const sdk = p.where(eq(p.name, "discord.js"));
const versions = await db.all(sdk);
const clients = await db.all(
  select({ version: p.version, name: s.name })
    .from(sdk.symbols)
    .where(eq(s.name, "Client")),
);

const methods = select({ version: p.version, name: s.name, signature: s.signature })
  .from(sdk.membersOf("Client"))
  .where(eq(s.kind, Kind.Method));
const allVersions = await db.all(methods);
```

Filters, ordering and limits on the package query apply before descent. Ordering and limits on the symbol query apply globally across the selected packages. Use `p.alias` to distinguish different sources for one version. Versions are strings and sort lexically. Unscoped `.from(s)` and `.from(membersOf(...))` still read the default or explicitly named source.

### SQLite snapshots (Node 24)

Create a local database once per immutable version from a synchronous package index. The writer reads every declaration, requires a new path and refuses to overwrite an existing file. Keep conversion off the request path.

```ts
import { connect, packages } from "@graindoc/crawler/aql";
import { openSQLite, writeSQLite } from "@graindoc/crawler/aql/sqlite";

// Run once when preparing the release.
writeSQLite(currentVersion, "current.sqlite");

// Open the saved file on the server. Pack and SQLite sources can coexist.
const current = openSQLite("current.sqlite");
const db = connect();
try {
  db.attach(current);
  db.attach(previousVersion, "previous");
  const available = await db.all(packages);
} finally {
  db.close();
  current.close();
}
```

The experimental Node entry uses `node:sqlite` and opens files read-only. The caller owns each file handle. `openSQLite(path)` compiles symbol queries to parameterized SQLite statements by default. Reuse the same query object to reuse the prepared statement for each open file. Use `openSQLite(path, { engine: "js" })` to compare the previous JS executor against the same file.

SQLite applies the parent constraint, filters, ordering and limit, and selects the required columns. Summary-only queries skip declaration data. A detail query joins the declaration table in the same statement. AQL still resolves export aliases and entry points, selects packages, combines results across files and applies output aliases in JS. Supplementary Unicode characters in a sorted column trigger a UTF-16 sort key to preserve JS ordering.

New snapshots include planner statistics and a compound kind/name index. Existing snapshots work without rebuilding. Regenerate them to get the new index and statistics. Budget one handle per open file. See the [storage comparison](../reference/bench/sqlite.md) for workloads and tradeoffs.

## Low-level navigation and parsing


Build a lookup index over a Graindoc API model. Use export paths for navigation and declaration IDs for cross-reference lookup.

```js
import { createCrawler } from "@graindoc/crawler";

const data = await fetch("/site.api.json").then(response => response.json());
const api = createCrawler(data);
const coordinate = "cargo:my-crate@1.2.0";
const navigation = api.children(coordinate);
const candidates = api.lookup(coordinate, ["Client", "new"]);
const link = candidates[0]?.symbol?.documentation.links?.[0];
const related = link && api.resolve(link.reference);
```

`lookup` can return multiple declarations, including overloads. `exportsOf` finds the public names that refer to a declaration. `walk` provides an iterator over a package's exports. The default tier is `public`. Supply `{ minimumRelease: "beta" }` to include beta symbols.

Use `entryPoints(coordinate)` to list available import paths and condition sets. Pass `{ entryPoint: { path: "./http-only" } }` to `lookup`, `children`, or `walk` to select an entry point. Include `conditions` to request an exact variant. Each route still resolves to its declaration's shared ID.

Use `inheritedMembers(symbol.id)` to get the declaration behind each inherited view and its specialized signature when available. Use `events(symbol.id)` to get typed listener parameters and links to their event declarations.

Use `resolveType` to render a return type, parameter type, or other type expression as linked segments.

Use `resolveSignature(symbol.signature)` to get the same display segments for the full declaration excerpt. For documentation, traverse `symbol.documentation.content` and pass each link node's `reference` to `api.resolve`. A reference can also carry an external `url`.

```js
const result = candidates[0]?.symbol?.signature.result_type;
const parts = result ? api.resolveType(result).parts : [];
for (const part of parts) {
  console.log(part.text, part.targets.map(target => target.symbol?.id));
}
```

A part with no targets is ordinary type text. A part with multiple targets represents merged or otherwise overlapping declarations. The result also exposes any references that lack a position.

For [fragmented outputs](../../docs/fragments.md), use `createFragmentCrawler(manifest, load)`. Its `openPackage` method loads the package metadata and provides entry point navigation. Call `symbol(id)` when you need the full declaration.

## Resolve symbols in a code excerpt

```ts
const crawler = createCrawler(model);
const parts = crawler.resolveExcerpt('npm:@example/catalog@1.0.0', 'const book: Book = lookup(id)');
const symbols = crawler.symbolsInExcerpt('npm:@example/catalog@1.0.0', 'Book | Book');
```

`resolveExcerpt` returns the original text split into parts with zero, one, or several targets. A repeated symbol appears once in `symbolsInExcerpt`. Both methods accept an entry point, minimum release, and optional source language. On an open fragment package the same methods take the excerpt directly and return symbol summaries from the loaded index. Use the full package index to resolve paths outside a scoped route. Passing an existing `TypeExpression` uses its recorded reference spans.

For your own name resolver, `parseExcerpt(text, { language })` in `@graindoc/model` returns the spelling, path segments, and half-open UTF-8 byte span of each lexical candidate. `resolveExcerptReferences(text, token => references, options)` turns those candidates into a standard Graindoc type expression. This is lexical analysis for documentation snippets. A compiler or explicit binding can supply precise targets for local variables and overloaded calls.

## Optional native index for the registry

The workspace includes a Node-API addon for the private output of `graindoc registry --format registry-cache`. Build it from the workspace root for the Node server's OS and CPU. The binary is separate from the npm package.

```sh
export GRAIN_CRAWLER_NATIVE="$(node packages/crawler/scripts/build-native.mjs)"
node --test packages/crawler/test/*.test.mjs
```

```js
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createNativeFragmentCrawler } from "@graindoc/crawler/native";

const read = file => readFile(join(directory, file));
const crawler = createNativeFragmentCrawler(
  (await read("manifest.json")).toString("utf8"), read, process.env.GRAIN_CRAWLER_NATIVE,
);
const view = await crawler.openPackage(id);
```

Supply the absolute path of a trusted addon from the same revision. The loader takes a function returning file buffers. Rust parses the package index on a libuv worker and retains it for the lifetime of the view. Lookups transfer matching summaries in batches. Declaration chunks still use the shared asynchronous JavaScript loader. Use `view.membersOf(id)` to list immediate member summaries in model order, including hidden members. Accessing `view.meta.symbols`, `view.meta.exports` or `view.meta.diagnostics` materializes the corresponding complete array in JavaScript.

Use the standard crawler for browsers, Workers and published artifacts. The Node adapter delegates legacy metadata and public route indexes to that crawler.

Pass `{ adaptive: true }` as the fourth argument to `createNativeFragmentCrawler` to select the parser per package. Small indexes and export tables with many full objects use JavaScript to avoid transferring those objects twice. Large compact indexes use the addon. Both backends index member relationships on first use and preserve declaration order in `membersOf` results.


## Navigate the declaration tree

Pass a full crawler or an opened fragment package to `symbolTree`. Containment follows symbol IDs, so export aliases do not duplicate declarations. Use the existing export lookup for public paths and entry point filters.

```js
import { symbolTree } from "@graindoc/crawler";

const tree = symbolTree(view);
const client = tree.get(clientId);
for (const member of client.children) {
  console.log(member.summary.name, member.parent.summary.name);
}
const declaration = await view.symbol(client.id);
```

`tree.roots` lists declarations without a parent. `node.walk()` yields the node and its descendants in depth-first order. `node.ancestors()` yields containing declarations nearest first. These lookups use summaries on fragment packages. With a full crawler, read `node.declaration`, `node.signature` or `node.documentation` directly. With a remote view, use `await view.symbol(node.id)`.

For inheritance, use `node.bases(node => crawler.symbol(node.summary.id))` with a full crawler or pass a synchronous reader for already loaded fragments. This iterator follows local class extension edges, stopping at missing declarations and cycles. `baseClass(symbol)` returns the immediate base ID. Use `canOverride(summary)` to filter candidates and `methodKey(symbol)` to compare method names within the same static or instance scope.

For a visitor that processes one kind of declaration, iterate the subtree and pass each match to a callback. Returning early stops the walk. The visitor controls when to load full declarations.

```js
function visitMethods(root, visit) {
  for (const node of root.walk()) {
    if (node.summary.kind === "method") visit(node, node.parent);
  }
}

visitMethods(client, (method, owner) => {
  console.log(owner?.summary.name, method.summary.name);
});
```

## Open one package

If you already have package metadata, supply the declaration chunks by index. Each view shares successful reads and retries failed reads. The loader can read files, object storage or memory.

```js
import { createPackageView, symbolTree } from "@graindoc/crawler";

const view = createPackageView(metadata, index => readChunk(metadata.chunks[index]));
const tree = symbolTree(view);
const names = tree.roots.map(node => node.summary.name);
```

The loader returns a decoded array of declarations or a promise for that array. Metadata is validated immediately. Chunks are validated on first access.

## Resolve exports

```js
const client = view.resolve("Client");
const login = view.resolve(["Client", "login"]);
const signature = login && (await view.symbol(login.id))?.signature;

for (const node of client?.walk() ?? []) {
  if (node.kind === "method") console.log(node.parent?.name, node.name);
}
```

A string names one export, including literal dots. Use an array for nested paths. `resolve` follows an alias to its declaration and returns `undefined` when the selection is missing or ambiguous. Pass `{ kind: "method", overload: 2 }` to select a specific overload, or use `lookup(path)` to enumerate candidates. The node's `id`, `name`, `kind`, `parent` and `children` come from the index. Use `id` to compare nodes across separate lookups.

## Query a catalog

Use `createDatabase({ packages, ecosystem, language, releases, load })` from
`@graindoc/crawler/aql` for a lazy catalog. Supply package names, their ecosystem
and language, an async `releases(name)` returning rows with name, version and a
globally unique alias, and an async `load(row)` returning the matching source.
The caller owns any SQLite handles. Package-only queries skip index reads.

```ts
const current = select(Package).where(eq(Package.name, "discord.js"));
const names = await db.all(select({ name: Method.name }).from(current));
```

Unscoped queries search every release. Use `db.get(statement)` for the first row
or `db.batch(statements)` for the first row of each statement in input order.
Both sides of a join and all statements in a batch share source reads.

## Relational queries

Use [Symbol, Declaration and Export](../aql/README.md#symbols-declarations-and-exports)
on a lazy view or SQLite snapshot. Binding IDs use the first declaration's opaque ID.
Numbered overloads in declaration order and explicit merged-declaration edges
group declarations. A summary-only view needs overload ordinals or merge edges
to identify merged parts. A shared path alone does not establish identity.
Rebuild older SQLite snapshots with writeSQLite before querying the new tables.
Existing queries continue to work with the old snapshot format.

### Hosted SQLite

The `@graindoc/crawler/aql/storage` entry point backs the hosted database in `@graindoc/reference/sqlite`. It uses synchronous SQLite storage with `sql.exec` and `transactionSync`. The engine indexes bindings, declarations and exports separately for each release and reuses the stored relationships after restart. Its SQL compiler handles text membership with `inArray`. It reads the declaration payload only for queries that request detail fields. Use the Reference package to manage imports and the storage schema.
