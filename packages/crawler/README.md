# @graindocs/crawler

Build a lookup index over a Grain API model. Use export paths for navigation and declaration IDs for cross-reference lookup.

```js
import { createCrawler } from "@graindocs/crawler";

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

For your own name resolver, `parseExcerpt(text, { language })` in `@graindocs/model` returns the spelling, path segments, and half-open UTF-8 byte span of each lexical candidate. `resolveExcerptReferences(text, token => references, options)` turns those candidates into a standard Grain type expression. This is lexical analysis for documentation snippets. A compiler or explicit binding can supply precise targets for local variables and overloaded calls.
