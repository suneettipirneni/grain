# @graindoc/aql

AQL is a typed query language for SDK packages and declarations. Declare a query once and pass its plan to an engine. The language imports no runtime modules. Its TypeScript definitions use the Grain model types.

```sh
npm install @graindoc/aql
```

## Select a package and its methods

```ts
import { eq, Method, on, Package, select, type RowOf } from "@graindoc/aql";

function methods(alias: string) {
  const pkg = select(Package).where(eq(Package.alias, alias));
  return select({ name: Method.name, signature: Method.signature })
    .from(select(Method).from(pkg.membersOf("Client")));
}

export const changes = methods("current")
  .leftJoin(methods("previous"), on(Method.path), on(Method.overload))
  .limit(100);

export type Change = RowOf<typeof changes>;
```

Each result has a `left` row and a matching `right` row or `null`. Use `innerJoin` to require a match. Use `on(Method.parent, Class.id)` to compare different columns. Each input retains its filters, order and limits. Multiple conditions must all match. Missing overload numbers match one another.

## Pass a query to an engine

The statement exposes a data-only `plan` that can be inspected or structured-cloned. TypeScript exports `Statement<Row>`, `SelectionPlan`, `JoinPlan` and `Plan` for consumers. The package provides no execution, database drivers or storage. Treat plans as trusted application code.

For Grain's reference implementation, install `@graindoc/crawler` separately. Import `connect` from `@graindoc/crawler/aql`, attach package views under the aliases used above, then pass the statement to `db.all(changes)` or `db.get(changes)`. See the [engine guide](https://github.com/suneettipirneni/grain/tree/main/packages/crawler#grain-aql-api-query-language).

## Symbols, declarations and exports

```ts
import { Symbol, Declaration, Export, select, eq, on } from "@graindoc/aql";

const login = select(Symbol).where(eq(Symbol.path, ["Client", "login"]));
const signatures = select({ signature: Declaration.signature }).from(Declaration);
const overloads = login.innerJoin(signatures, on(Symbol.id, Declaration.symbolId));
const aliases = login.innerJoin(select(Export), on(Symbol.id, Export.symbolId));
```

One binding can have multiple declarations and multiple exported names. Query
the two relationships independently to avoid multiplying overloads by aliases.
`Symbol.parentId` points to the containing binding. `Declaration.parent` points
to its exact containing declaration. Each declaration keeps its original model
ID. Exports are unique per binding, entry point, condition set and path.
Filter `Export.path` with path segments and `Export.entryPoint` with a string.
Scope each side with `.from(select(Package).where(...))` or join on
`Package.alias` as an additional key when comparing multiple snapshots of one release.
The older `symbols` collection remains a declaration-level view.

### Membership and navigation

Use `select(Declaration).where(inArray(Declaration.id, ids))` for a set of text IDs. Results retain source order and repeated IDs do not duplicate rows. An empty list matches nothing.

Hosted reference sources make their compressed navigation index available through `select({ index: Package.navigation }).from(Package)`. This optional binary field is projection-only. Ordinary package queries omit it. Sources without a navigation index return `undefined` for this field.
