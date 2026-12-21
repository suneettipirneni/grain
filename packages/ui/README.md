# Graindoc UI

The registry explorer and the local component preview share this source package. It contains the shadcn Base Nova catalog, Base UI primitives, Lucide icons, and a Tailwind CSS 4 theme. Each component has a separate entry point so importing a button does not import the charts or highlighter.

## Try the system

From the workspace root, run `pnpm --filter @grain/ui dev`. The preview lets you switch themes, copy semantic CSS variables from the palette, compare button sizes and disabled states, and inspect pill and rounded release badges with optional status dots. Search the module index to read a component's source or copy its import path. The preview loads the selected source on demand.

Run `pnpm --filter @grain/ui typecheck` and `pnpm --filter @grain/ui build:preview` to check the package and build the preview into `.grain/ui-preview`.

## Use in a workspace app

Add `"@grain/ui": "workspace:*"` to the app's dependencies. Use a bundler that compiles TSX and processes Tailwind CSS 4. The [registry explorer](../../apps/registry-docs/app/global.css) uses the PostCSS plugin and Next.js `transpilePackages`.

Import the stylesheet once, before your application CSS. It includes Tailwind's reset, shared tokens, utilities for the package components, and animation variants. Add source paths relative to your stylesheet for any utilities in the consuming app.

```css
@import "@grain/ui/styles.css";
@source "../components";
```

Load Inter Variable and JetBrains Mono Variable in the app, or use the system fallbacks. Put `data-theme="dark"` or the `dark` class on the root element for dark mode, including portaled overlays. Wrap tooltip consumers in `TooltipProvider` from `@grain/ui/components/tooltip`.

```tsx
import { Download } from "lucide-react";
import { Badge } from "@grain/ui/components/badge";
import { Button } from "@grain/ui/components/button";

export function ReleaseActions({ version, onDownload }: { version: string; onDownload: () => void }) {
  return (
    <div className="flex items-center gap-2">
      <Badge variant="version">{version}</Badge>
      <Button variant="outline" onClick={onDownload}>
        <Download data-icon="inline-start" />
        Download
      </Button>
    </div>
  );
}
```

## Layered summaries

Use a `LayerCard` for related content with a secondary row of metrics or controls. Keep the main content in the body and pass the secondary row as `footer`. The footer stays at the bottom of a stretched card.

```tsx
import { Badge } from "@grain/ui/components/badge";
import { LayerCard } from "@grain/ui/components/layer-card";

export function ReleaseSummary({ version }: { version: string }) {
  return (
    <LayerCard footer={<Badge variant="success" shape="pill" dot>Stable</Badge>}>
      <h3>Release {version}</h3>
    </LayerCard>
  );
}
```

## Visual conventions

| Element | Guidance |
| --- | --- |
| Type | Use Inter for labels and prose. Reserve JetBrains Mono for versions, code, and identifiers. |
| Surfaces | Use background for the page, muted for quiet areas, card for grouped content, layer behind a raised card and popover for overlays. |
| Actions | Use the primary button for the main action, outline for alternatives, ghost for quiet tools and destructive for removal. |
| Density | Pair 36 px default buttons with inputs. Use 32 px small buttons in compact toolbars, 40 px large buttons for emphasis and the 44 px large input and toggle groups for page search. |
| Selection | Use a segment toggle group for view modes, joined for related alternatives with shared edges, and choice for freestanding options. Keep selection, hover and keyboard focus visually distinct. |
| Status | Pair a version badge with a text label. Success, warning and destructive describe meaning independently of the brand accent. |
| Depth | Use the control shadow for fields, action for primary buttons, surface for cards and floating for menus and dialogs. |

Edit [shared tokens](src/styles/globals.css) for changes across the system. Add component variants in the owning module and leave positioning to the consumer. The visual references are [Untitled UI actions](https://www.untitledui.com/react/components/buttons) and [Kumo semantic colors](https://kumo-ui.com/colors/).

## Maintain the catalog

Run the shadcn CLI from `packages/ui`. Inspect the local configuration with `pnpm dlx shadcn@latest info` and preview changes with `pnpm dlx shadcn@latest add button --diff`. Review changes before replacing customized variants. The [shadcn workspace configuration](https://ui.shadcn.com/docs/monorepo) routes shared UI to this package. The preview discovers component files automatically.

## React Actions

Use `action` for a command and `changeAction` for a controlled selection. Both accept synchronous functions and functions returning a promise. Return the promise so React can track the entire operation.

```tsx
"use client";

import { startTransition, useState } from "react";
import { Switch } from "@grain/ui/components/switch";

export function Notifications({ initial, saveAction }: {
  initial: boolean;
  saveAction: (next: boolean) => Promise<boolean>;
}) {
  const [enabled, setEnabled] = useState(initial);
  const [error, setError] = useState("");

  async function changeAction(next: boolean) {
    try {
      const confirmed = await saveAction(next);
      startTransition(() => {
        setEnabled(confirmed);
        setError("");
      });
    } catch {
      setError("Could not save notifications. Try again.");
    }
  }

  return (
    <>
      <Switch aria-label="Notifications" checked={enabled} changeAction={changeAction} />
      <span role="status">{error}</span>
    </>
  );
}
```

The switch previews the requested value immediately. It queues edits in order and reconciles with the confirmed prop when the Action finishes. Handle expected errors in the owner and leave its confirmed value unchanged to roll back. Unexpected throws reach the nearest React error boundary. Use `useOptimistic` in the owner too when other content should update immediately. For local choices, `useOptimisticChoice` from `@grain/ui/hooks/use-action` returns a value and a setter to pass as an Action.

| Interaction | Props |
| --- | --- |
| Button, menu item or toast action | `action={() => save()}` |
| React form | `<form action={saveForm}><Button type="submit">Save</Button></form>` |
| Command item or OTP completion | `action={(value) => submit(value)}` |
| Switch, checkbox or menu checkbox | `checked` and `changeAction` |
| Toggle | `pressed` and `changeAction` |
| Tabs, toggle groups, radio groups, selects, comboboxes, sliders, navigation menus and accordions | `value` and `changeAction` |
| Dialogs, sheets, drawers, popovers, menus, tooltips, hover cards, sidebars and collapsibles | `open` and `changeAction` |

Buttons disable while their Action or parent form submission is pending. Controls with a DOM root expose `aria-busy` and `data-pending` while saving. Select and combobox triggers expose the same state. Existing events run synchronously first. Call `event.preventDefault()` for a click or `details.cancel()` for a Base UI change to veto the Action. Keep controlled text input updates synchronous and defer expensive results with `useDeferredValue`.

Run `node packages/conformance/browser-ui-actions.mjs` against the local Vite dev server to verify queued writes, rollback, cancellation and form state. Set `GRAIN_UI_URL` if the server uses a different port.
