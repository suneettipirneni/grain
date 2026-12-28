# @graindoc/reference

Read a package on the server, then render as much of it as you like. Your application owns the routes, HTML, cache policy and storage.

## Read one npm article

Install `@graindoc/npm` on the server. Create the reader once in a server-only module. With Node 24 and a writable working directory, the default store lives in `.grain/npm`.

```ts
import { npmPackage } from "@graindoc/npm/store";

const docs = npmPackage("discord.js@14.29.0");

export async function loadArticle(symbol: string) {
  return docs.getArticle(symbol);
}

const result = await loadArticle("Client.login");
if (result?.status === "found") {
  console.log(result.declaration.signature.text);
}
```

The first read resolves and imports the release. Concurrent reads share that work. A failed import can retry on the next read. Pass `{ entryPoint: "./v10" }` for a subpath such as `discord-api-types@0.38.62`. Keep package names and versions in trusted server configuration.

A route loader can return the result directly. Map `undefined` to the framework’s missing-page response. For `status === "ambiguous"`, show `choices` and pass the chosen ID with the path on the next request. A found article contains the declaration, projected member signatures and summaries, and public link targets. The application owns its URLs.

### Migrating from `@graindoc/reference/release`

Use `packageReader` and `packageView` from `@graindoc/reference/server` in place of `fromRows`, `bindDeclarations` and `stableReference`. Navigation, aliases and declaration promises now use the same reader as the SDK.

```ts
import { packageView } from "@graindoc/reference/server";

const index = await docs.getPackageIndex();
if (index) {
  const view = packageView(index, { getDeclaration: id => docs.getDeclaration(id) });
  const matches = view.lookup(["Client"]);
}
```

For `@graindoc/reference/client/npm/release`, check `page.status` after awaiting `npmPage(id)`. A `ready` page has `release` and `details`. A `failed` page has `message`. Hosts can supply an existing release with `provideRelease({ release, details })` and call the returned cleanup when it unmounts.

The npm archive reader skips nested dependencies and unsafe paths. It reads optional JavaScript and declaration maps for comments up to 2 MiB per file and 8 MiB total.

## Query a saved model

If your build already produced a model, import it once. This example reads the public [catalog](https://handbook.graindoc.dev/catalog.api.json) saved as `catalog.api.json`. Run it with Node 24 and `@graindoc/client`.

```ts
import { readFile } from "node:fs/promises";
import { sqlite } from "@graindoc/client/sqlite";
import { packageReader, packageView } from "@graindoc/client/helpers";

const db = await sqlite(":memory:");
try {
  await db.save(JSON.parse(await readFile("catalog.api.json", "utf8")));
  const books = packageReader(db, "npm:@example/catalog@1.0.0");
  const article = await books.getArticle({ path: ["findBook"], overload: 2 });
  if (article?.status === "found") console.log(article.declaration.signature.text);

  // Only a navigation UI needs the full list of paths.
  const index = await books.getPackageIndex();
  if (index) console.log(packageView(index, { article }).find("Book.title"));
} finally {
  db.close();
}
```

For a persistent database, save at build time and open the database on the server. Request `getPreviews(ids)` for up to 48 visible rows. Missing and inaccessible IDs retain their positions as null. AQL projections control which fields cross the loader boundary. Keep the database and its access policy on the server.

## Render with React

Use React 19 and import `@graindoc/reference/styles.css` from a Tailwind CSS 4 entry point for the supplied styles. Ordinary anchors work without a provider. Use Base UI's `render` prop to change one element.

```tsx
import { DocsLink } from "@graindoc/reference";
import { MemberRow, MemberName } from "@graindoc/reference/members";

export function ClientLink() {
  return (
    <MemberRow render={<DocsLink href="/api/client" />}>
      <MemberName>Client</MemberName>
    </MemberRow>
  );
}
```

For site-wide client routing, pass a link component and an optional navigation function to `DocsProvider` in your client shell. External URLs and downloads retain native anchors. Nested providers inherit these choices.

```tsx
<DocsProvider Link={Link} navigate={(href, options) =>
  options?.replace ? router.replace(href) : router.push(href)
}>
  {children}
</DocsProvider>
```

In v2, replace the removed `/tanstack-start` adapter with your own route loaders. Pass your router link and navigation callback to `DocsProvider`.

## Traverse members

Use `symbolTree(view)` from `@graindoc/crawler` to navigate symbols directly. The tree reads parent and child summaries without loading declarations. Read `node.declaration` for details on a local index or `await view.symbol(node.id)` with remote storage.

The `/members` entry exports the data helpers alongside the UI. `memberEntries(props)` merges direct and inherited entries with their destinations. Filter or reorder these summaries before resolving the visible rows.

```tsx
const entries = memberEntries(props).filter(entry => !entry.inherited);
const rows = useMemberRows(props, entries.slice(0, 20));
```

Each row retains its underlying symbol when available. For React, `useMembers(props, filter, fallback?)` from `@graindoc/reference/member-data` resolves visible rows with signatures, summaries and origin labels under Suspense. The optional fallback takes the package name, exact version and member path. Use `memberSummary(text)` separately for a short description. Pass `layoutSignature` from `@graindoc/reference/signature-layout` to `DocsProvider` for line breaks that preserve linked fragments.

## Compose a page

Use `ReferencePage` for the default three-column view. Use the same data props with `ReferenceRoot` when you want to own the layout. Children can be omitted, moved or replaced. Layout parts pass through native props and expose stable `data-slot` selectors.

```tsx
import {
  ReferenceRoot, ReferenceGrid, ReferenceSidebar, ReferenceHeader,
  ReferenceNavigation, ReferenceContent, ReferenceToolbar, ReferenceBreadcrumbs,
  ReferenceBody, ReferenceOutline, useReferencePage, type ReferencePageProps,
} from "@graindoc/reference/layout";

function PackageVersion() {
  const { id } = useReferencePage();
  return <small>{id.version}</small>;
}

export function ApiPage(props: ReferencePageProps) {
  return (
    <ReferenceRoot {...props}>
      <ReferenceGrid>
        <ReferenceSidebar>
          <ReferenceHeader />
          <ReferenceNavigation />
        </ReferenceSidebar>
        <ReferenceContent>
          <ReferenceToolbar>
            <ReferenceBreadcrumbs />
            <PackageVersion />
          </ReferenceToolbar>
          <ReferenceBody />
        </ReferenceContent>
        <ReferenceOutline />
      </ReferenceGrid>
    </ReferenceRoot>
  );
}
```

`ReferenceRoot` provides the resolved symbol, package, view and link helpers through `useReferencePage()`. `ReferenceSidebar`, `ReferenceToolbar`, `ReferenceContent` and `ReferenceOutline` render defaults when children are omitted. Pass explicit children to replace their contents. `ReferenceBody` handles the overview, declarations, Suspense and adjacent exports.

## Customize members and declarations

The following row uses your own ordering and keeps the signature optional. The list, item, body, heading, name, signature, origin and description parts support Base UI’s `render` prop. Use `MemberLink` for an anchor or `MemberRow` for a static row. Both support `render`.

```tsx
import {
  MemberList, MemberItem, MemberLink, MemberBody, MemberHeading, MemberName,
  MemberSignature, MemberOrigin, MemberDescription, ReferenceOptions, type MemberListProps,
} from "@graindoc/reference/members";
import { ReferencePage, type ReferencePageProps } from "@graindoc/reference/layout";

function CompactMembers({ entries, href }: MemberListProps) {
  return (
    <MemberList>
      {entries.map((entry, index) => (
        <MemberItem key={index}>
          <MemberLink href={href(entry)}>
            <MemberBody>
              <MemberHeading>
                <MemberName>{entry.export.path.at(-1)}</MemberName>
              </MemberHeading>
              <MemberDescription render={<small />}>{entry.symbol?.kind}</MemberDescription>
            </MemberBody>
          </MemberLink>
        </MemberItem>
      ))}
    </MemberList>
  );
}

export function CompactPage(props: ReferencePageProps) {
  return (
    <ReferenceOptions value={{ MemberList: CompactMembers }}>
      <ReferencePage {...props} />
    </ReferenceOptions>
  );
}
```

A custom member list receives the owner, entries, view and link helpers. Include `owner.inherited_members` when you want inherited rows. Use `MemberOrigin` for inherited or overridden labels and `MemberSignature` for the full signature.

Set `Declaration` on `ReferenceOptions` to replace the article while retaining the page shell. Its `DeclarationProps` include the symbol, view, overloads and link helpers. The package root exports `SymbolName`, `Documentation`, `Signature`, `Parameter`, `Returns`, `Source` and the other individual model renderers. The `/events`, `/package` and `/declaration` subpaths expose complete sections for custom layouts.

## TanStack Start

Define a shared catalog in a module that both the server and client can import. The home pin selects the default package and symbol. Each catalog entry supports runtime latest resolution. An optional `pins` array can include additional exact versions.

```ts
import { createReferenceCatalog } from "@graindoc/reference/catalog";

const home = { name: "discord.js", version: "14.28.1", entry: ".", path: "Client" };
export const site = createReferenceCatalog({ catalog: [home], home });
```

Import `validateReferenceHref` from `@graindoc/reference/catalog` for the server function validator. Call `site.requireRelease(href)` on the server before opening a release. In the application route, call your server function directly.

```ts
loader: ({ location }) => getPage({ data: location.href })
```

For the home route pass `site.homeReference`. Own redirects, search serialization, response headers and page metadata in the application. Preserve repeated symbol and condition parameters.

### Query a selection during SSR

Use `site.open(db, href).getArticle()` in the loader with a Grain database. This validates the catalog release before reading it. For separate navigation, use `site.open(db, href).getPackageIndex()` and reuse the resulting index across sibling routes. Handle missing and ambiguous results as described above.
