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

### Select an exported declaration

```ts
import { declarationAt, select, symbols } from "@graindoc/aql";

const login = select({ docs: symbols.documentation })
  .from(declarationAt(["Client", "login"], { overload: 2 }));
```

Use `select(Package).where(...).declarationAt(path, options)` to scope the
lookup. The Crawler 1.2 executor respects entry points, release visibility,
aliases and CommonJS exports. An ID disambiguates matches within the selected
path. An overload set defaults to its first declaration. Ambiguous declarations
of different kinds require a kind or matching ID.
