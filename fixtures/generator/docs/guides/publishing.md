---
order: 20
---
# Publishing

Build your site, then serve the output directory with any static web host. You do not need a running Grain process in production.

## Deployment paths

Set `--base /docs/` when publishing beneath a subdirectory. Grain applies the prefix to page links, styles, fonts, search, and images.

```sh
grain build docs --base /docs/ --url https://example.com
```

Providing a canonical origin enables a sitemap and canonical page links.

## Output ownership

Grain tracks the files it creates. Deleted source pages disappear from the next build, while unrelated files added to an existing generated directory remain intact.

Return to the [configuration reference](../reference/configuration.md).
