# Graindoc documentation

[handbook.graindoc.dev](https://handbook.graindoc.dev) is the standalone handbook. The [registry explorer](../registry-docs) has its own Vercel project.

## Build and verify

Use Node 24, pnpm 11.25.0, a Rust toolchain supporting edition 2024, and tar. From the checkout root run these commands.

```sh
pnpm install --frozen-lockfile
pnpm --filter @graindoc/fumadocs build
pnpm --filter @grain/docs build
pnpm --filter @grain/docs test
```

For local development run `pnpm --filter @grain/docs dev` after building the adapter. Both dev and build first generate the public API model from [graindoc.json](graindoc.json), prepare the checked-in model, create the bookshop and reader archives, and bundle the interactive preview. Restart dev after changing declaration inputs. If you change the Fumadocs adapter itself, rebuild that package first.

From `apps/docs`, run `graindoc --list` to inspect the four projects. Use `graindoc --filter sdk` for the linked SDK reference or `graindoc --filter sample` for the downloadable catalog’s browser data. The two bookshop projects write snapshots under `.grain`. The reader build copies them into the demo after Vite clears its output. Use `cargo run --locked -p grain-cli -- --list` if the local CLI is not on PATH.

Use TypeScript for runnable examples. Write Node 24 scripts as `.mts`, framework modules as `.ts` and React components as `.tsx`. Use pnpm for package commands. Keep filenames, commands and the downloaded sources in sync.

Author pages under [content/docs](content/docs) and order them in [meta.json](content/docs/meta.json). Each separator in the metadata starts a collapsible sidebar section and an in-page outline. Within a section the footer follows the list order. For independent language or framework alternatives, set the next destination in [navigation.ts](lib/navigation.ts). Keep existing slugs stable. Register a linked diagram in [diagram.tsx](components/diagram.tsx) and embed it with `<Diagram kind="architecture" />`. Check the caption, keyboard links, narrow layout and dark theme when editing it.

Teach one change at a time. Give the reader a result they can inspect before introducing another concept. Use `<Checkpoint question="…">` around an explanation when the reader can predict an outcome. Keep the first hosting and React examples independent of the bookshop setup. If the example needs a new service or framework, link it as an optional next step.

The loader combines the guides and generated API pages. The static search index includes both. The test checks all HTML routes against the index, local links and anchors, and loads catalog declarations from the exported files.

## Maintain the TypeScript tutorial

The five steps are [start](content/docs/start.mdx), [update-reference](content/docs/update-reference.mdx), [reader](content/docs/reader.mdx), [React hooks](content/docs/react-reader.mdx) and [publish](content/docs/publish.mdx). Keep the heading order in sync with the homepage. [The archive builder](scripts/catalog.mjs) extracts explicitly named code blocks and the pinned CLI install from those lessons. The first download only needs TypeScript. The solution adds the CLI, both overloads, the Vite and Hono app, the React picker and the URL check. Neither archive includes deployment automation.

After building the handbook, run `node --test test/catalog-tutorial.test.mjs` here. Set `GRAIN_BIN` when using a binary outside `target/debug`. The test supplies the local compiler and CLI so it can run before npm publication. Smoke-test the public install separately when releasing.

## Maintain the lessons

The handbook uses Fumadocs. The [React reader](../../examples/vite-hono) uses Graindoc primitives. Its downloaded source uses npm dependencies, Hono and browser history. The download script includes the checked-in catalog and its language inputs. The nested pnpm overrides are only for developing Graindoc locally. The online demo builds the same components with Vite, a hash router and static JSON. The docs build only needs the root workspace installation.

The two public models in `fixtures/` are verified `api/model.json` outputs of [release.mts](../../examples/polyglot/release.mts) with catalog versions 1.0.0 and 1.1.0. Generate each in a fresh checkout following the continuous delivery lesson. Copy the checked outputs to `build-100.json` and `build-110.json` respectively. After changing either one, rerun the export tests and follow the three “Try in browser” links. Check the corresponding 1104 × 704 screenshots, video captions and written steps before updating the media in `public/lessons/`.

## Publish a snapshot

Deploy only `apps/docs/out`. The build combines `vercel.static.json` with redirects from the original API reference scope in `out/vercel.json`. Keep this generated file in place. Select the **grain-handbook** project using the Vercel CLI and verify its team before deploying. From the linked output directory run `vercel deploy --prod --skip-domain --archive=tgz`. Check a guide, deep API route, search and the sample picker on the staged deployment. Run `vercel promote DEPLOYMENT_URL` and recheck the public domain.
