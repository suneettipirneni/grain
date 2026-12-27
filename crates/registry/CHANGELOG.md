# grain-registry

## 1.3.3

- Update grain-core to 1.0.0.
- Update grain-extractor-python to 0.1.3.
- Update grain-extractor-rust to 0.1.3.
- Update grain-extractor-typescript to 0.4.2.
- Update grain-resolver to 0.1.3.

## 1.3.2

- Update grain-core to 0.3.0.
- Update grain-extractor-python to 0.1.2.
- Update grain-extractor-rust to 0.1.2.
- Update grain-extractor-typescript to 0.4.1.
- Update grain-resolver to 0.1.2.

## 1.3.1

- Update grain-core to 0.2.2.
- Update grain-extractor-typescript to 0.4.0.

## 1.3.0

- Use tsrs by default for TypeScript extraction, reusable sessions and declaration rollups and map declarations back to local sources. The default build requires Rust 1.100. The JSDoc parser now records typedef sources and inherited events. Custom TypeScript installations use the Node bridge. Set `GRAIN_TYPESCRIPT_BACKEND=bridge` to opt into that backend.
- Update grain-extractor-typescript to 0.3.0.

## 1.2.0

- Reuse the pnpm workspace when adding companion declarations such as `@types/react`. Pinned public releases can also use pnpm with `--offline` or `--types-package`.
- Set `GRAIN_NPM_INSTALLER=pnpm` to install pinned public npm releases with pnpm and read their dependency graphs from the pnpm lockfile. This reduces temporary storage use for large packages such as Prisma.

## 1.1.1

- Speed up linking, trimming and fragment publication for large packages. Add optional in-process TypeScript extraction with the tsrs Cargo feature and a built-in JSDoc parser. Update the registry compiler to TypeScript 7.1.2 and refresh the Fumadocs UI dependency.
- Update grain-core to 0.2.1.
- Update grain-extractor-typescript to 0.2.0.
- Update grain-model to 0.1.1.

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
