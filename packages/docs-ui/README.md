# @grain/docs-ui

Private workspace components for rendering [Grain JSON](../../docs/format.md) with React 19 and the shadcn primitives in `@grain/ui`. Bundle the TSX source with your app. In a Tailwind v4 stylesheet, import `@grain/ui/styles.css` and then `@grain/docs-ui/styles.css`. Wrap the page in `.grain-docs` for the theme mappings. Use the rendered `data-slot` attributes to style individual sections.

## Stream a declaration

Start the [query](../react/README.md) in the route loader. Render the stream near the root and send the response as React produces it. No registry router, browser globals or package search UI are required.

```tsx
import { ApiStream, loadApiQuery } from "@graindoc/react/stream";
import { DocsProvider, Symbol as Declaration } from "@grain/docs-ui";

const query = loadApiQuery(client, {
  package: "npm:discord-api-types@0.38.62",
  entryPoint: { path: "./v10" },
  path: ["RESTPutAPIApplicationCommandsResult"],
  declaration: true,
});

const page = (
  <main className="grain-docs">
    <DocsProvider hrefFor={ref => ref?.target ? "/symbols/" + encodeURIComponent(ref.target) : undefined}>
      <ApiStream query={query} initial="declaration">
        {view => view ? <Declaration value={view.symbol} /> : <p>Unknown symbol</p>}
      </ApiStream>
    </DocsProvider>
  </main>
);
```

Keep the query request-scoped. With artifacts available, the first HTML includes the linked signature. Syntax highlighting can finish separately. During a slow generation step, call `prepareTypeScript()` when starting generation to overlap grammar setup with I/O. Use the default shell mode if the page layout should appear during generation. See the [SSR benchmark](../../benchmarks/README.md#react-declaration-ssr).

## Compose your own layout

Pass a raw symbol to `Symbol` for the full article. Children replace its default sections. You can also use each section independently.

```tsx
import { SymbolHeader, Signature, Documentation, Parameters } from "@grain/docs-ui";

<article>
  <SymbolHeader value={symbol} />
  <Signature value={symbol.signature} />
  <Documentation value={symbol.documentation} />
  <Parameters value={symbol.signature} documentation={symbol.documentation} />
</article>
```

## Component inputs

Unless shown otherwise, pass the corresponding model field as `value`.

| Exports | Input and behavior |
| --- | --- |
| `DocsProvider`, `useDocs` | Provide or read a crawler or fragment `view` implementing `Resolver`, a `language` (default TypeScript), a URL builder of type `HrefFor`, or custom `Link` and `TypeLink` components. The default handles embedded spans and safe external URLs. Return undefined from `hrefFor` for unresolved references. |
| `PackageId`, `EntryPoint` | Package identity and version, or entry path and conditions. |
| `SymbolSummary`, `SymbolHeader`, `SymbolName`, `SymbolKind` | A summary with optional `href`, a symbol identity for the header or name, or a kind string for the badge. |
| `Release`, `Visibility`, `Overload` | Badges for the corresponding symbol fields. |
| `Source`, `Deprecation`, `Diagnostic` | A source location with optional `href`, deprecation metadata, or a diagnostic. |
| `Signature` | Signature with linked references. Set `highlight={false}` to skip Shiki, or supply a custom `fallback` while it loads. |
| `TypeExpression`, `TypeReference`, `Reference` | A type with spans, one spelled reference, or a reference with optional children for its label. |
| `GenericParameter`, `Heritage`, `Parameter`, `DefaultValue` | Individual generic bounds, inheritance clause, parameter with type and default, or default text with optional `reference`. |
| `ReturnType`, `Parameters`, `Returns` | Pass a signature. The latter two accept `documentation` to pair descriptions with the types. |
| `Export`, `Relation`, `Event`, `InheritedMember` | One export path, relation edge, event or inherited member with its target. |
| `Documentation`, `DocNode`, `DocExample` | Public documentation, one structured node or a standalone example. |
| `DocSection`, `Identifier`, `CopyCode` | A heading with `title`, optional `count` and children, a breakable `text` label, or a button to copy `text`. |
| `CodeBlock`, `LinkedType`, `ParameterName` | Lower-level primitives for `text` and `language` inside Suspense, a resolved `expression` with `hrefFor`, or a `parameter` with optional `inline` and `python` flags. |
| `signatureDocs`, `DocumentationBody`, `DocumentContent` | Split documentation with `signatureDocs(documentation, signature)`. Render the resulting `documentation` or section `content` with an explicit `hrefFor`. |
