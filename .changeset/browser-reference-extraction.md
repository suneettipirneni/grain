---
"@graindoc/wasm": minor
"@graindoc/npm": patch
---

Add `extract(input)` to the WASM package for linked models without TypeScript compiler diagnostics or Markdown rendering. Existing `generate(input)` behavior is unchanged.

Use this mode for npm extraction to avoid browser stack exhaustion and preserve overloads and signature links in large packages such as discord.js. Re-extract previously simplified snapshots to recover missing declarations.
