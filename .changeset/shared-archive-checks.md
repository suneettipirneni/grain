---
"@graindoc/reference": patch
"@graindoc/server": patch
---

Apply the same npm archive checks to browser and server extraction. Skip nested dependencies and invalid paths, keep optional source reads bounded, and reject malformed integrity strings.
