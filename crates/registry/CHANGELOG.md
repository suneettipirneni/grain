# grain-registry

## 1.1.0

- Expose installed sibling entry points in the registry extension when extracting an npm subpath. Consumers can offer navigation without compiling every declaration.

## 1.0.0

- Allow verified direct downloads for eligible pinned public npm releases. Rust callers must add `public_tarball: None` to existing `NpmOptions` literals to retain npm installation. Set `Some(None)` to fetch registry metadata or `Some(Some(path))` to supply trusted metadata for that version.
  
  Resolve installed npm dependency graphs in parallel with TypeScript extraction.
- Update grain-core to 0.2.0.
- Update grain-extractor-python to 0.1.1.
- Update grain-extractor-rust to 0.1.1.
- Update grain-extractor-typescript to 0.1.1.
- Update grain-resolver to 0.1.1.

## 0.1.0

- Initial public release of Grain, a toolkit for extracting, linking, and serving API documentation across Rust, TypeScript, and Python.
