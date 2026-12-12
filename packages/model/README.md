# @graindocs/model

Read Grain API models in Node or a browser. The parser accepts a JSON string or an already-decoded value. It validates the wire format and rejects duplicate package and symbol identities.

```js
import { parseApiModel, packageCoordinate } from "@graindocs/model";

const model = parseApiModel(await fetch("/package.api.json").then(response => response.json()));
const packageNames = model.packages.map(pkg => packageCoordinate(pkg.id));
```

The package includes TypeScript definitions and exports the language-neutral JSON Schema as `@graindocs/model/schema-v1.json`.

## Reading code examples

```ts
import { documentationExamples, type Symbol as ApiSymbol } from "@graindocs/model";

function examplesFor(symbol: ApiSymbol) {
  return documentationExamples(symbol.documentation);
}
```

The result contains `{ code, language? }` entries in display order, including standalone blocks. Use `symbol.documentation.content` to render the surrounding captions and prose. The helper reads full symbols from either a complete model or a fragment chunk.

## TypeScript signature views

Use `@graindocs/model/typescript` to derive a linked display signature on demand. Pass a TypeScript JavaScript compiler API instance and callbacks for resolving symbols and reading interface members. This example uses a single parsed TypeScript package.

```js
import ts from "typescript";
import { typescriptSignature } from "@graindocs/model/typescript";

const byId = new Map(pkg.symbols.map(symbol => [symbol.id, symbol]));
const display = await typescriptSignature(
  ts, byId.get(id), "expand",
  async ref => byId.get(ref.target),
  async owner => pkg.symbols.filter(s =>
    s.parent === owner.id && s.visibility === "public" && !s.hidden &&
    ["property", "method", "index-signature", "call-signature"].includes(s.kind)
  ),
);
```

The result is a `TypeExpression` with UTF-8 byte spans. Use `view.resolveType(display)` with a fragment crawler to render its links. The stored signature stays unchanged. For incremental expansion, pass the desired depth as the sixth argument (1 through 6, default 6). The result includes `canExpand` to indicate whether another level may be available. If the work or output budget is exhausted, the original signature is returned with `limited: true`.

- `simplify` removes repeated union and intersection terms, merges compatible object fields, and reduces common utilities and short aliases.
- `expand` follows linked aliases, substitutes generic arguments, and shows interface fields. It can render `Record<string, number>` as `{ [key: string]: number }`.

The transform uses the compiler's syntax tree. It leaves unresolved and recursive names in place, bounds the size and depth of expansions, and does not evaluate arbitrary conditional types. To resolve additional packages, use the reference selector and the callback's second argument (the owning symbol) to locate a dependency.

Rust callers can use `grain_core::typescript_signature(&model, &id, TypeView::ExpandTo(1), compiler_path)`. The Rust entry point requires Node and a trusted installation of the JavaScript compiler API, such as TypeScript 5.9. It follows linked symbol IDs in the supplied model.
