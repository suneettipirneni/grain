use std::{io, path::PathBuf};

use axum::Router;
use grain_server::Artifacts;

#[tokio::main(flavor = "current_thread")]
async fn main() -> io::Result<()> {
    let directory = std::env::args_os()
        .nth(1)
        .map_or_else(|| PathBuf::from("dist/api"), PathBuf::from);
    let router = Router::new().nest("/grain", Artifacts::new(directory).router());
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 3101)).await?;
    axum::serve(listener, router).await
}
