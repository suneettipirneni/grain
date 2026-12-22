# @graindoc/reference

Precompiled React components for TanStack Router, API reference styles and a WASI package extractor. Consumers need no Rust toolchain and no TypeScript source loader.

Install with React 19, TanStack Router and Tailwind CSS 4. Import `@graindoc/reference/styles.css` from your Tailwind entry point. Render links inside a TanStack Router provider. Use a search parser and serializer that preserve repeated `symbol` and `condition` keys.

```tsx
import { DocsLink } from "@graindoc/reference/components/docs-link";

export function ClientLink() {
  return <DocsLink href="/npm/discord.js?symbol=Client">Client</DocsLink>;
}
```

The root export contains the documentation renderers. `@graindoc/reference/worker.wasm` exports a WASI module for server-side extraction. Hosts supply WASI functions and a synchronous `grain.append_block` callback. Instantiate separately for each request. The browser fallback uses `@graindoc/wasm` in a module worker.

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

The following row uses your own ordering and keeps the signature optional. The list, item, body, heading, name, signature, origin and description parts support Base UI’s `render` prop. Use `MemberLink` inside a TanStack router or `MemberRow` for a static row.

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
