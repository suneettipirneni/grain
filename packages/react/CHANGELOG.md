# @graindocs/react

## 0.3.0

- Share a client and its cached requests across React components with `GrainProvider` and `useGrainClient()`. Nested providers can select a different client for part of the page. Existing hooks continue to accept an explicit client.

## 0.2.1

- Update @graindocs/crawler to 0.3.0.
- Update @graindocs/client to 0.1.2.

## 0.2.0

- Stream navigation and declarations independently with `ApiStream`. Start a custom renderer alongside artifact requests with `createApiRenderer`, and opt into loading transitions with `ApiBoundary` or `ApiStream` and the optional `@graindocs/react/stream.css` stylesheet.
- Update @graindocs/crawler to 0.2.0.
- Update @graindocs/model to 0.2.0.
- Update @graindocs/client to 0.1.1.

## 0.1.0

- Initial public release of Grain, a toolkit for extracting, linking, and serving API documentation across Rust, TypeScript, and Python.
