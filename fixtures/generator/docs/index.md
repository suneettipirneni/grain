---
title: Getting started
description: Turn a folder of Markdown into documentation you can publish anywhere.
order: -10
---
# Getting started

Grain builds your documentation into a complete static site. Write in Markdown, preview your changes locally, and publish the generated files to your preferred host.

## Create your first site

Start with a `docs` directory and an `index.md` file. Your first heading becomes the page title, and the file's location determines its URL.

```sh
mkdir docs
printf '# Hello, world\n' > docs/index.md
grain dev docs
```

Open the local address printed in your terminal. As you edit, Grain rebuilds the site and refreshes the preview.

<!-- grain:include _includes/preview.md -->

## Organize your content

Keep related pages together. Grain finds your Markdown files and builds navigation automatically.

| Source file | Published page |
| --- | --- |
| `docs/index.md` | `/` |
| `docs/guides/writing.md` | `/guides/writing/` |
| `docs/guides/index.md` | `/guides/` |

Read the [writing guide](guides/writing.md) to add page metadata, code examples, and links. For publishing under a subdirectory, see [deployment paths](guides/publishing.md#deployment-paths).

## Build for production

The build command writes HTML, styles, and local search assets into `dist/docs`.

```sh
grain build docs --title "My project"
```

Upload that directory to a static host. Pages and navigation work without JavaScript; search and copy buttons are optional browser enhancements.

## Next steps

- [Write your first guide](guides/writing.md)
- [Configure your site](reference/configuration.md)
- [Publish your documentation](guides/publishing.md)
