# @graindoc/model

Read Graindoc API models in Node or a browser. The parser accepts a JSON string or an already-decoded value. It validates the wire format and rejects duplicate package and symbol identities.

```js
import { parseApiModel, packageCoordinate } from "@graindoc/model";

const model = parseApiModel(await fetch("/package.api.json").then(response => response.json()));
const packageNames = model.packages.map(pkg => packageCoordinate(pkg.id));
```

The package includes TypeScript definitions and exports the language-neutral JSON Schema as `@graindoc/model/schema-v1.json`.

## Parse an authored reference

```ts
import { Reference } from "@graindoc/model/reference";

const client = new Reference("npm:discord.js@14.28.1#Client");
const method = new Reference("(on:2)", client);
method.path;                      // ["Client", "on"]
method.overload;                  // 2
method.parent?.toString();        // "npm:discord.js@14.28.1#Client"
client.child("a.b").path;         // ["Client", "a.b"]
Reference.parse("Client..on");    // null
Reference.canParse("Client.on");  // true

const portable = method.toReference();
```

The constructor throws `TypeError` for malformed syntax. Use `Reference.parse(input, base?)` for untrusted input. A relative path appends to the base, `::Name` or `crate::Name` starts at its package root, and an explicit package replaces the base. Use `.child(name)` for a literal name that must stay inside the current path. The immutable `.parent` is `null` at the top. Changing the path clears a previous leaf selector.

- Write `package#path`, optionally adding an ecosystem and version. `npm:@scope/lib@1.0.0#` selects a package overview. For a package base use `npm:mitt@3.0.1` or `mitt@3.0.1#`. Bare `mitt@3.0.1` is ambiguous and rejected. Omitted ecosystems and versions stay omitted. `pnpm` and `uv` normalize to `npm` and `pypi`.
- Separate names with `.` or `::`. Use double-quoted JSON strings for literal punctuation and escapes. Names are never percent-decoded. A final `()` is optional. Use one terminal selector such as `(Mode:enum)` or `(make:2)`. Overloads start at 1. Rust prefixes such as `struct@Client` and `fn@read` also work. Use the terminal syntax for custom kinds.
- In Grain syntax `Client#login` names a package and a path. Adapt JSDoc instance syntax before parsing. Pass the selector alone, excluding Markdown, the `{@link}` wrapper and any label. Keep URLs and opaque model target IDs separate.
- `String(ref)` and `JSON.stringify(ref)` serialize canonical selector text. `ref.toReference({ path: "./v10", conditions: [] })` makes a fresh model object with an optional entry point. Omitting conditions leaves the variant open. An empty list selects the unconditioned variant.

Parsing performs no I/O, access checks or symbol resolution. Treat the result as a selector. It is never a validated hyperlink.

## Reading code examples

```ts
import { documentationExamples, type Symbol as ApiSymbol } from "@graindoc/model";

function examplesFor(symbol: ApiSymbol) {
  return documentationExamples(symbol.documentation);
}
```

The result contains `{ code, language? }` entries in display order, including standalone blocks. Use `symbol.documentation.content` to render the surrounding captions and prose. The helper reads full symbols from either a complete model or a fragment chunk.

## TypeScript signature views

Use `@graindoc/model/typescript` to derive a linked display signature on demand. Pass a TypeScript JavaScript compiler API instance and callbacks for resolving symbols and reading interface members. This example uses a single parsed TypeScript package.

```js
import ts from "typescript";
import { typescriptSignature } from "@graindoc/model/typescript";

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
