# @graindoc/wasm

## 0.4.1

- Update @graindoc/model to 1.0.0.

## 0.4.0

- Add `storedTypeView` in `@graindoc/wasm` to expand or simplify a TypeScript declaration from a scoped package reader. Bound linked reads and preserve the transformed signature's own references.

## 0.3.1

- Update @graindoc/model to 0.3.0.

## 0.3.0

- Add `extract(input)` to the WASM package for linked models without TypeScript compiler diagnostics or Markdown rendering. Existing `generate(input)` behavior is unchanged.
  
  Use this mode for npm extraction to avoid browser stack exhaustion and preserve overloads and signature links in large packages such as discord.js. Re-extract previously simplified snapshots to recover missing declarations.

## 0.2.0

- Expand and simplify linked TypeScript declarations on demand in browser workers using typeView. Share the bounded traversal of linked symbols with the native TypeScript view without modifying the stored declaration.

## 0.1.0

- Generate linked API models and public Markdown in a browser worker with `@graindoc/wasm`. The tsrs adapter accepts a package of in-memory TypeScript declarations on wasm32. No project files are uploaded.
- Update @graindoc/model to 0.2.1.
