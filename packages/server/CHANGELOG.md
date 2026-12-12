# @graindocs/server

## 0.2.0

- Add `createTanStackStartHandlers` at `@graindocs/server/tanstack-start` to serve Grain artifacts through GET and HEAD routes.

## 0.1.1

- Reduce filesystem scheduling overhead in the Rust artifact server and bound queued file data in the Node directory source when clients read slowly.
- Update @graindocs/model to 0.2.0.

## 0.1.0

- Initial public release of Grain, a toolkit for extracting, linking, and serving API documentation across Rust, TypeScript, and Python.
