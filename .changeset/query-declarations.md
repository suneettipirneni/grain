---
"@graindoc/crawler": major
"@graindoc/reference": minor
---

Use Grain AQL (API Query Language) to declare reusable symbol queries with membersOf, where, orderBy, limit and select, then run them against local or remote package views. Open in-memory packs synchronously with lazy decoding by default or eager decoding for bulk reads.

Replace node.load() with node.declaration on full models and in-memory indexes, or await view.symbol(node.id) for remote fragments. The reference server entry requires node:zlib.
