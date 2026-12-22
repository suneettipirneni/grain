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
