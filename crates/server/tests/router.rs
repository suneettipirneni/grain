use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Method, Request, StatusCode, header},
};
use grain_server::Artifacts;
use tower::ServiceExt;

#[tokio::test]
async fn serves_artifacts_under_a_prefix() {
    let directory = tempfile::tempdir().unwrap();
    let file = "chunks/0123456789abcdef-2.json";
    std::fs::create_dir_all(directory.path().join("chunks")).unwrap();
    std::fs::write(directory.path().join("manifest.json"), r#"{"packages":[]}"#).unwrap();
    std::fs::write(directory.path().join(file), "[]").unwrap();
    std::fs::write(directory.path().join("unrelated.json"), "{}").unwrap();
    let app = Router::new().nest("/grain", Artifacts::new(directory.path()).router());
    let request = |method, path: &str| {
        Request::builder()
            .method(method)
            .uri(format!("/grain/{path}"))
    };
    let manifest = app
        .clone()
        .oneshot(
            request(Method::GET, "manifest.json")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(manifest.status(), StatusCode::OK);
    assert_eq!(
        manifest.headers()[header::CACHE_CONTROL],
        "public, max-age=0, must-revalidate"
    );
    assert_eq!(
        to_bytes(manifest.into_body(), 1024).await.unwrap(),
        r#"{"packages":[]}"#
    );
    let chunk = app
        .clone()
        .oneshot(request(Method::GET, file).body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(chunk.status(), StatusCode::OK);
    assert_eq!(
        chunk.headers()[header::CACHE_CONTROL],
        "public, max-age=31536000, immutable"
    );
    let etag = chunk.headers()[header::ETAG].clone();
    assert_eq!(to_bytes(chunk.into_body(), 1024).await.unwrap(), "[]");
    let cached = app
        .clone()
        .oneshot(
            request(Method::GET, file)
                .header(header::IF_NONE_MATCH, etag)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(cached.status(), StatusCode::NOT_MODIFIED);
    assert!(to_bytes(cached.into_body(), 1024).await.unwrap().is_empty());
    let head = app
        .clone()
        .oneshot(request(Method::HEAD, file).body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(head.headers()[header::CONTENT_LENGTH], "2");
    assert!(to_bytes(head.into_body(), 1024).await.unwrap().is_empty());
    assert_eq!(
        app.clone()
            .oneshot(request(Method::POST, file).body(Body::empty()).unwrap())
            .await
            .unwrap()
            .status(),
        StatusCode::METHOD_NOT_ALLOWED,
    );
    assert_eq!(
        app.oneshot(
            request(Method::GET, "unrelated.json")
                .body(Body::empty())
                .unwrap()
        )
        .await
        .unwrap()
        .status(),
        StatusCode::NOT_FOUND,
    );
}

#[tokio::test]
async fn streams_across_block_boundaries_and_honors_opened_length() {
    let directory = tempfile::tempdir().unwrap();
    let app = Artifacts::new(directory.path()).router();
    let path = directory.path().join("model.json");
    for len in [0, 1, 128 * 1024, 256 * 1024 + 7] {
        let bytes: Vec<_> = (0..len).map(|i| (i % 251) as u8).collect();
        std::fs::write(&path, &bytes).unwrap();
        let response = app
            .clone()
            .oneshot(Request::get("/model.json").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CONTENT_LENGTH], len.to_string());
        // A mutable file can grow while the response is in flight.
        std::fs::OpenOptions::new()
            .write(true)
            .open(&path)
            .unwrap()
            .set_len(len as u64 + 1)
            .unwrap();
        assert_eq!(to_bytes(response.into_body(), len).await.unwrap(), bytes);
    }
}

#[cfg(unix)]
#[tokio::test]
async fn rechecks_directory_containment_after_replacement() {
    let directory = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    let router = Artifacts::new(directory.path()).router();
    let path = directory.path().join("manifest.json");
    let other = outside.path().join("manifest.json");
    std::fs::write(&path, "{}").unwrap();
    std::fs::write(&other, "{}").unwrap();
    let request = || Request::get("/manifest.json").body(Body::empty()).unwrap();
    assert_eq!(
        router.clone().oneshot(request()).await.unwrap().status(),
        StatusCode::OK
    );
    std::fs::remove_file(&path).unwrap();
    std::os::unix::fs::symlink(other, path).unwrap();
    assert_eq!(
        router.oneshot(request()).await.unwrap().status(),
        StatusCode::NOT_FOUND
    );
}
