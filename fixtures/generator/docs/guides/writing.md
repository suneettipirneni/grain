---
description: Keep useful documentation close to the work it explains.
order: 10
---
# Writing documentation

Use ordinary Markdown for paragraphs, lists, tables, and code. Links are resolved from the file where you write them, including content pulled in from another file.

## Page metadata

An optional YAML block controls the page title, description, URL, and navigation order.

```yaml
---
title: Your first request
description: Connect to the service and send a request.
slug: guides/first-request
order: 10
---
```

## Code examples

Name the language after the opening fence to enable highlighting. Copying a code block preserves its original text.

```rust
fn main() {
    let message = "Hello from Grain";
    println!("{message}");
}
```

## Café and Unicode

Headings keep meaningful Unicode characters in their anchors. Link directly to [this section](#café-and-unicode), or return to [getting started](../index.md).

![A document connected to a published page](../assets/document.svg)

## Reuse content

Include shared Markdown with an explicit directive:

```markdown
<!-- grain:include ../_includes/preview.md -->
```

The directive inside this code block is displayed literally. Included text retains its source location for link diagnostics.

## A deliberately long example

```text
This line is intentionally long to verify that a code sample scrolls inside its own container without widening the page or hiding navigation on a small screen. 0123456789abcdefghijklmnopqrstuvwxyz
```
