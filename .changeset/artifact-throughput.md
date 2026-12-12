---
"grain-server": patch
"@graindocs/server": patch
---

Reduce filesystem scheduling overhead in the Rust artifact server and bound queued file data in the Node directory source when clients read slowly.
