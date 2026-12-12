---
title: Send your first request
description: Use linked types to follow the shape of a request through each library.
package: npm:@grain/site-typescript@1.0.0
order: 10
---
# Send your first request

## Usage

Create a {@link Request}, then call {@link send}. The [string overload](api:npm:@grain/site-typescript@1.0.0#(parse:2)) also produces a request.

```ts
const reply = send({ query: "café" });
```

{@link TextContainer} shows an inherited method with its type specialized to `string`. {@link RequestAlias} leads to the same declaration as `Request`.

The native counterpart is {@link cargo:grain-site-rust@0.1.0#make | Rust's make function}. Inspect {@link cargo:grain-site-rust@0.1.0#State | State} for its trait implementations.

## Literal examples

Code keeps `{@link Missing}` literal.

```text
{@link Missing}
```
