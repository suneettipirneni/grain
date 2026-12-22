---
"@graindoc/crawler": minor
---

Compile AQL symbol queries to prepared SQLite statements by default for SQLite snapshots. Use openSQLite(path, { engine: "js" }) for the previous executor. New snapshots include query planner statistics and a kind/name index. Packs and remote views continue to use JavaScript.

Use the symbol ID index for exact matches, including reference page and member queries.
