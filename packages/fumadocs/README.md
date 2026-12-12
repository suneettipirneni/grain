# @graindocs/fumadocs

Add Grain-generated API references to a Fumadocs site and use declarations directly in hand-written MDX. The adapter reads a linked Grain v1 JSON model on the server. Your existing Fumadocs loader builds the sidebar, search index, and static routes.

## Run the example

From the Grain workspace root, run the following commands and open `/docs` on the local server. The example includes a generated TypeScript and Python model and a hand-written catalog guide.

```sh
pnpm install --frozen-lockfile
pnpm --filter @graindocs/fumadocs build
pnpm --filter @grain/example-fumadocs dev
```

To regenerate the sample model after editing the declarations, run `cargo run -p grain-cli -- run --config examples/fumadocs/grain.json`. For your own project, extract and link the packages you want to document. The [Grain setup guide](../../README.md#getting-started) shows the commands for TypeScript, Python, and Rust.

## Add the source to Fumadocs

In this workspace, add `"@graindocs/fumadocs": "workspace:^"` to the site's dependencies. The adapter targets Fumadocs Core 16.20.4 or newer in the 16.x series and React 19.2+. Use the same copy of `fumadocs-core` as your site. For a separate project before registry publication, pack the Grain model, crawler, and adapter packages with pnpm and install those tarballs together.

```ts
// lib/source.ts
import { createGrainSource } from '@graindocs/fumadocs';
import { loader } from 'fumadocs-core/source';
import { defineDocs } from 'fumadocs-mdx/macro';
import model from './sdk.api.json';

const guides = defineDocs({ dir: 'content/docs' });
export const api = createGrainSource(model, { prefix: 'api' });
export const source = loader({ guide: guides.toFumadocsSource(), api }, { baseUrl: '/docs' });
```

This mounts the API overview at `/docs/api`. Each package version gets its own overview. Public paths, including subpath exports and aliases, link to the corresponding declaration. Overloads have separate URLs derived from their symbol IDs. The optional `title` defaults to “API reference”. The optional `minimumRelease` defaults to `public` and also accepts `beta`, `alpha`, and `internal`. The source follows Grain’s export visibility and hidden-ancestor filtering. See the [Fumadocs source contract](https://www.fumadocs.dev/docs/headless/source-api/source).

## Render API pages and register guide components

Register the components once in your catch-all docs route. Use the URL from your loader, including the current locale if applicable. React Server Components can pass these functions directly.

```tsx
import Link from 'next/link';
import defaultComponents from 'fumadocs-ui/mdx';
import { api, source } from './lib/source';

const options = { Link, urlFor: (slugs: string[]) => source.getPage(slugs)?.url };
const components = {
  ...defaultComponents,
  ...api.createComponents({ ...options, defaultPackage: '@example/catalog' }),
};

// Inside the route, after looking up page and handling a missing page
const content = page.type === 'api'
  ? <page.data.body {...options} />
  : <page.data.body components={components} />;
```

Place `content` inside `DocsBody`, render the title with `DocsTitle`, and pass the API page’s `page.data.toc` to `DocsPage`. Use `source.generateParams()` for static pages and `createFromSource(source)` for Fumadocs search. The generated pages supply structured search data for declarations and their documentation. To rewrite links to your own guides or external reference sites, pass `resolveLink(reference)` in the render options. The same options apply to embedded signatures.

## Write a guide

With the components registered, authors can use them directly in MDX. For TSX, import the configured components by name. The [component registry](../../examples/fumadocs/lib/mdx.ts) exports them and declares their props for MDX editors that support provided component types.

```mdx
Look up the ISBN using <ApiLink symbol="findBook" overload={2}>the string overload</ApiLink>.
Each result is a <ApiLink symbol="Book" />.

<ApiSignature symbol="findBook" overload={2} />

<ApiSummary package="catalog-tools" symbol="normalize_title" />
```

- `ApiLink` creates an inline link. It uses the public symbol path as its label or accepts custom children.
- `ApiSignature` embeds the extracted declaration and links the types in its signature.
- `ApiSummary` embeds the opening documentation paragraph, including its formatting and resolved references.

All three use the same selectors. Use `symbol="Client.send"`, Rust syntax such as `symbol="Client::new"`, or an array such as `symbol={['object', 'property.with.dots']}` for literal segments. Select a package by name or by exact coordinate such as `npm:@example/catalog@1.0.0`. Use `entryPoint="./client"`, `kind="interface"`, or `overload={2}` to disambiguate. An entry-point object can also select export conditions. An unknown or ambiguous reference raises an error when the guide renders, including during a static build.

The [working guide](../../examples/fumadocs/content/docs/index.mdx) uses all three components. The [example route](../../examples/fumadocs/app/docs/[[...slug]]/page.tsx) shows registration, metadata, navigation, and the page layout.

## Link code examples

The adapter can link ordinary fenced examples and extracted documentation code blocks. Lexical matches use exported paths. For a call with several overloads or a local import alias, give the guide an explicit binding. Review [the example configuration](../../examples/fumadocs/lib/mdx.ts) and [its MDX compiler settings](../../examples/fumadocs/source.config.ts).

1. In the Fumadocs MDX config, set `mdxOptions.rehypeCodeOptions.tokens` to `'jsx'` and enable `addLanguageClass: true`. This exposes the highlighted token elements to the adapter.
2. Pass your current `pre` renderer as `Pre` and register the returned `pre` in your MDX components. This preserves your code block's syntax colors, copy controls, and line markup.
3. Import `@graindocs/fumadocs/style.css` and wrap the article or docs layout in `GrainReferencePreviews` from `@graindocs/fumadocs/previews`. Linked tokens show the declaration and its opening documentation on hover or keyboard focus. Clicking follows the host loader's URL.

```tsx
const components = {
  ...defaultComponents,
  ...api.createComponents({
    ...options,
    Pre: defaultComponents.pre,
    defaultPackage: '@example/catalog',
    exampleSymbols: { findBook: { symbol: 'findBook', overload: 2 } },
  }),
};
```

For a self-contained snippet, `ApiExample` accepts its own language, package, and bindings. This also works directly in TSX.

```mdx
<ApiExample
  language="typescript"
  package="@example/catalog"
  code={'const item: Book = lookup("978-1-23456-789-0");'}
  symbols={{ lookup: { symbol: 'findBook', overload: 2 } }}
/>
```

Compiler-annotated signatures retain their exact links. Plain snippets use lexical matching, so inferred instance methods, import scope, and overload selection can require explicit bindings. Ambiguous tokens remain readable as code. String literals and comments are skipped according to the supplied language.
