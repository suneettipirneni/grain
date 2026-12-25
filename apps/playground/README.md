# Local AQL playground

Build from the monorepo root with Node 24 and the pinned Rust toolchain including wasm32-wasip1.

```sh
pnpm install --frozen-lockfile
pnpm --filter @graindoc/wasm build
pnpm --filter @graindoc/npm build
pnpm --filter @grain/playground build
```

Open apps/playground/dist/index.html directly in Chromium. The file includes the query engine, sql.js, compiler, fonts and icons. To include offline demo data explicitly run `pnpm --filter @grain/playground demo` before the final build. That optional command fetches two public releases.

To try nested AQL offline, save the demo and select **Client children** from the query examples. Remove `children` to read just the owner, or add `signature: { text: true }` inside the child selection.

Packages opens the SQLite library. Extracting a package contacts the public registry, parses inert declaration files, and leaves the model in memory. Save commits the model. Search a path, choose a result, edit its selection and run. Expand and Simplify work locally on linked TypeScript declarations through @graindoc/wasm. The editor accepts a constrained syntax and preserves multiple bindings and overloads. The snippets show example application code. They are separate from the editor.

Run `pnpm --filter @grain/playground test` with Playwright Chromium installed. The test intercepts npm with an inert fixture, disconnects, reloads and checks WASM views, pin retention, export and removal. The browser SQLite adapter currently writes whole database images. Use Download SQLite for backups and avoid concurrent editing in environments without Web Locks.
