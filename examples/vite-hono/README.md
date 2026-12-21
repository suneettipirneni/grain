# Bookshop reader

This is a standalone TypeScript application powered by Vite with React Router, Graindoc React hooks and a Node Hono server. Use Node 24.2+ and pnpm. The [standalone download](https://handbook.graindoc.dev/reader.tar.gz) includes the catalog model and source files. The route loader caches one client per release. `ReaderRoute` shares it with the sidebar and declaration through `GrainProvider` from `@graindoc/react`. Call `useApiPackages()` or `useApiNavigation(pkg)` inside the provider. The [React tutorial](https://handbook.graindoc.dev/react-reader) adds a picker that uses the same cache.

From the unpacked `vite-hono` directory, run the following commands.

```sh
pnpm install
pnpm add --save-dev @graindoc/cli
pnpm exec graindoc --config preview.json
pnpm run build
pnpm test
pnpm start
```

If pnpm returns 404 for a Graindoc package, follow [Install Graindoc from source](https://handbook.graindoc.dev/quickstart#install-graindoc).

Run `pnpm run typecheck` to check the app, server and tests without bundling. The build also runs this check. Node 24 runs the server and tests directly. Vite compiles the TSX for the browser.

The preview config uses the saved model. With Python 3.9+ and TypeScript installed, run `pnpm exec graindoc` to refresh both the model and browser files from the sources. For the two-project setup, follow the [quickstart](https://handbook.graindoc.dev/quickstart) from its project root.

If you are developing Graindoc in its own repository, the nested pnpm workspace uses local library overrides. The [reader config](graindoc.json) inherits the Fumadocs example’s TypeScript and Python inputs and keeps its own outputs under `.grain`. The download bundles those inputs directly. From the Graindoc checkout root, use Python 3.9 or newer and run the following commands.

```sh
pnpm install --frozen-lockfile
pnpm --dir examples/vite-hono install --frozen-lockfile
(cd examples && cargo run --locked -p grain-cli -- --filter vite-hono)
pnpm --dir examples/vite-hono build
pnpm --dir examples/vite-hono test
pnpm --dir examples/vite-hono start
```

Open http://127.0.0.1:4101. For hot reload, leave Hono running and use `pnpm run dev` from the app directory in another terminal. Open http://127.0.0.1:5173. Vite proxies /api to Hono.

To compare two public [bookshop snapshots](https://handbook.graindoc.dev/releases), copy the contents of each snapshot's api directory to .grain/build-100 and .grain/build-110 inside this app and restart Hono. Open /docs/build-100/@shop~web/display and follow the references. The example assumes one version per unique package name per snapshot, top-level declarations with simple names, and the sample prose and link formats. The catalog and bookshop use different starting routes. For production, package the server dependencies, dist, and the selected public snapshots together. Keep private data out of these directories.
