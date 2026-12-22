---
"@graindoc/crawler": major
---

Run AQL queries through a client-owned connection with a precompiled Rust WebAssembly engine. Import connect, select and typed columns from @graindoc/crawler/aql. Replace the preview query.run(view) with db.attach(view) followed by await db.all(query). Use db.get(query) for one row and db.close() when finished.
