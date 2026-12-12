---
"grain-extractor-typescript": patch
"grain-core": patch
---

Reduce repeated work during TypeScript declaration extraction, linking and fragment generation for large packages with many exported types.

Skip redundant empty ambient interface fallbacks when the TypeScript standard library already supplies their definitions. Assemble inherited property signatures in Rust and reuse common type data within each owner.

Batch module exports and declaration lookups across entry points for packages with many subpaths.
