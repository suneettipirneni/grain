# @graindoc/wasm

Generate a linked Graindoc model and public Markdown from TypeScript declaration text. The napi-rs WASI module runs tsrs and the Graindoc linker in the browser.

```ts
import { generate } from "@graindoc/wasm";

const { model, markdown } = await generate({
  name: "catalog",
  version: "1.0.0",
  files: { "index.d.ts": "/** @public */ export interface Book { title: string }" },
});
console.log(model.packages[0].diagnostics ?? [], markdown["index.md"]);
```

Use a module worker for interactive apps. The first call loads a WASM asset. Later calls reuse the compiler module and start with fresh, case-sensitive files. Supply all referenced declarations under relative paths and use `entry` to override `index.d.ts`. Review diagnostics before sharing results. The full model may contain internal declarations.

Use `const model = await extract(input)` from `@graindoc/wasm` when you only need the linked model. It accepts the same declaration files as `generate` and skips Markdown rendering and TypeScript compiler diagnostics. This avoids a full semantic check that can overflow the browser stack on deeply nested types. Grain can still report documentation and linking issues. Invalid file paths and missing entries still reject the request. Use `generate` when you need compiler errors or Markdown.

See the [handbook](https://grain-handbook.vercel.app/wasm) and the [Vite example](./example). From the repository root with Node 24 and the pinned Rust toolchain:

```sh
rustup target add wasm32-wasip1
pnpm install --frozen-lockfile
pnpm --filter @graindoc/wasm build
pnpm --filter @graindoc/wasm test
pnpm --filter @graindoc/wasm dev
```

For browser verification, install Chromium using `pnpm --filter @grain/conformance exec playwright install chromium` and run `node packages/conformance/browser-wasm.mjs`. The production test serves only static assets, generates a reference, disconnects and verifies an edited model.

## Generate several packages together

Pass one declaration tree per package. The returned array follows the input order even when workers finish in a different order.

```ts
import { generateMany } from "@graindoc/wasm";

const packages = ["catalog", "checkout"].map(name => ({
  name,
  version: "1.0.0",
  files: { "index.d.ts": "export declare function ready(): boolean;" },
}));
const [catalog, checkout] = await generateMany(packages, { threads: "auto" });
console.log(catalog.model, checkout.markdown);
```

Omit the options for automatic sizing. The pool uses the browser’s reported hardware concurrency, up to four workers and at most one per package. If the browser omits this hint, it uses one. Each worker loads a separate compiler and reuses it for the rest of the batch. Workers stop when the batch completes or a package fails.

Use `{ threads: 2 }` to cap the batch at two workers or `{ threads: 1 }` to minimize memory. A positive integer overrides the automatic cap. One large declaration tree stays on a single worker. The browser must support module workers and your site must allow worker scripts.

## On-demand type views

In a module worker, call `await typeView(model, declaration.id, { mode: "expand", depth: 2 })` from `@graindoc/wasm`. The WASI module traverses linked TypeScript declarations with the native 2,048-symbol limit. The browser loads the TypeScript parser for display transforms. Use `"simplify"` for a simplified view. Depth ranges from 1 to 6. The returned text and reference offsets are specific to the view. Keep the authored signature for the original view. Source models may contain internal declarations, so scope inputs to data the reader can access.

## Expand a stored declaration

Use a scoped [package reader](../client) in a worker. Pass the declaration ID from a selected binding. The transform reads local linked types and interface members on demand.

```ts
import { storedTypeView } from "@graindoc/wasm/stored"

const view = await storedTypeView(reader, id, { mode: "expand", depth: 2 })
console.log(view.text, view.references)
```

Use `mode: "simplify"` for a simplified signature. Render the returned references against the returned text. The reader must identify one saved TypeScript model. The operation follows up to eight edges within that scope, rejects oversized reads beyond 2,048 declarations and checks an optional abort signal between batches. It never imports dependencies. When you already have a model, call `typeView(model, id, options)` directly.
