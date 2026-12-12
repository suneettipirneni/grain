---
order: 30
---
# Configuration

A `grain.json` file is optional for a Markdown-only site. Use it when you want to keep publishing settings alongside your content.

```json
{
  "site": {
    "title": "My project",
    "content": "./docs",
    "output": "./dist/docs",
    "base": "/"
  }
}
```

## Site settings

| Setting | Purpose |
| --- | --- |
| `title` | The name shown in the site header |
| `content` | Directory containing Markdown and assets |
| `output` | Generated site destination |
| `base` | URL path prefix, such as `/docs/` |
| `url` | Canonical origin used for sitemap URLs |

Paths are relative to the configuration file that declares them. Use `extends` to share settings between projects.

## Draft pages

Set `draft: true` in frontmatter to omit a page from production builds. The local preview includes drafts so you can review them before publication.
