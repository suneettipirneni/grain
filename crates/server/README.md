# grain-server

Mount generated Graindoc artifacts inside an Axum application. Point the router at the directory containing the output of `graindoc fragment`, or at a directory containing a single `model.json`.

```rust
use axum::Router;
use grain_server::Artifacts;

let app: Router = Router::new().nest("/grain", Artifacts::new("dist/api").router());
```

The router streams JSON files, supports HEAD and ETags, and marks content-addressed artifacts as immutable. The manifest and single-file model revalidate.

Run the workspace example at `http://127.0.0.1:3101/grain/`.

```sh
cargo run -p grain-server --features example-server --example serve -- dist/api
```
