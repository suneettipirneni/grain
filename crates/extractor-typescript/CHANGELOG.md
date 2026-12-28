# grain-extractor-typescript

## 0.4.3

- Keep one verified result with its compiler state and discard both on worker failure. Documentation edits use full extraction just like other edits. Remove the experimental `GRAIN_EXPERIMENTAL_PROSE_REUSE` environment setting. It no longer accelerates fixed-width comment edits.

## 0.4.2

- Update grain-core to 1.0.0.

## 0.4.1

- Update grain-core to 0.3.0.

## 0.4.0

- Add a WebAssembly reference extraction API that skips TypeScript diagnostics for documentation consumers that only need declarations and exports.
  
  Optionally enrich TypeScript declarations using mapped JavaScript documentation from the same package.
- Update grain-core to 0.2.2.

## 0.3.0

- Support package-local declaration maps, declaration rollups, and reusable extraction sessions with the in-process tsrs compiler. Native sessions verify the observed inputs before reusing a result and rebuild after edits.
- Generate linked API models and public Markdown in a browser worker with `@graindoc/wasm`. The tsrs adapter accepts a package of in-memory TypeScript declarations on wasm32. No project files are uploaded.
- Use tsrs by default for TypeScript extraction, reusable sessions and declaration rollups and map declarations back to local sources. The default build requires Rust 1.100. The JSDoc parser now records typedef sources and inherited events. Custom TypeScript installations use the Node bridge. Set `GRAIN_TYPESCRIPT_BACKEND=bridge` to opt into that backend.
- Match TypeScript's declaration order for re-exports and discover namespace members before their namespace in the tsrs adapter.

## 0.2.0

- Speed up linking, trimming and fragment publication for large packages. Add optional in-process TypeScript extraction with the tsrs Cargo feature and a built-in JSDoc parser. Update the registry compiler to TypeScript 7.1.2 and refresh the Fumadocs UI dependency.
- Update grain-core to 0.2.1.
- Update grain-model to 0.1.1.

## 0.1.2

- Honor an explicitly named manifest when identifying local TypeScript declarations. Include the attempted path and build guidance for a missing declaration entry.

## 0.1.1

- Reduce repeated work during TypeScript declaration extraction, linking and fragment generation for large packages with many exported types.
  
  Skip redundant empty ambient interface fallbacks when the TypeScript standard library already supplies their definitions. Assemble inherited property signatures in Rust and reuse common type data within each owner.
  
  Batch module exports and declaration lookups across entry points for packages with many subpaths.
- Update grain-core to 0.2.0.

## 0.1.0

- Initial public release of Grain, a toolkit for extracting, linking, and serving API documentation across Rust, TypeScript, and Python.
