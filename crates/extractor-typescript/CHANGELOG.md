# grain-extractor-typescript

## 0.1.1

- Reduce repeated work during TypeScript declaration extraction, linking and fragment generation for large packages with many exported types.
  
  Skip redundant empty ambient interface fallbacks when the TypeScript standard library already supplies their definitions. Assemble inherited property signatures in Rust and reuse common type data within each owner.
  
  Batch module exports and declaration lookups across entry points for packages with many subpaths.
- Update grain-core to 0.2.0.

## 0.1.0

- Initial public release of Grain, a toolkit for extracting, linking, and serving API documentation across Rust, TypeScript, and Python.
