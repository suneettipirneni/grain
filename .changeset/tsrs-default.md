---
"grain-extractor-typescript": minor
"grain-cli": minor
"grain-registry": minor
---

Use tsrs by default for TypeScript extraction, reusable sessions and declaration rollups and map declarations back to local sources. The default build requires Rust 1.100. The JSDoc parser now records typedef sources and inherited events. Custom TypeScript installations use the Node bridge. Set `GRAIN_TYPESCRIPT_BACKEND=bridge` to opt into that backend.
