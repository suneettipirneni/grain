//! Axum adapter for Grain's generated JSON artifacts.
//!
//! Nest [`Artifacts::router`] under the URL where your documentation client will connect.

use std::{
    io::{self, ErrorKind},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use axum::{
    Router,
    body::Body,
    extract::State,
    http::{HeaderMap, HeaderValue, Method, StatusCode, Uri, header},
    response::{IntoResponse, Response},
    routing::any,
};
use tokio::{fs::File, io::AsyncReadExt, task};
use tokio_util::io::ReaderStream;

const CACHE_IMMUTABLE: &str = "public, max-age=31536000, immutable";
const CACHE_MUTABLE: &str = "public, max-age=0, must-revalidate";

#[derive(Clone, Debug)]
pub struct Artifacts {
    directory: PathBuf,
    allow_origin: Option<HeaderValue>,
}

impl Artifacts {
    pub fn new(directory: impl Into<PathBuf>) -> Self {
        Self {
            directory: directory.into(),
            allow_origin: None,
        }
    }

    /// Set Access-Control-Allow-Origin for cross-origin documentation clients.
    #[must_use]
    pub fn allow_origin(mut self, origin: HeaderValue) -> Self {
        self.allow_origin = Some(origin);
        self
    }

    pub fn router(self) -> Router {
        Router::new()
            .route("/{*artifact}", any(serve))
            .with_state(self)
    }
}

async fn serve(
    State(artifacts): State<Artifacts>,
    method: Method,
    uri: Uri,
    request_headers: HeaderMap,
) -> Response {
    let path = uri.path().strip_prefix('/').unwrap_or_default();
    let digest = fragment_digest(path);
    let result = if digest.is_none() && !matches!(path, "manifest.json" | "model.json") {
        failure(&method, StatusCode::NOT_FOUND, r#"{"error":"Not found"}"#)
    } else if method != Method::GET && method != Method::HEAD {
        let mut response = failure(
            &method,
            StatusCode::METHOD_NOT_ALLOWED,
            r#"{"error":"Method not allowed"}"#,
        );
        response
            .headers_mut()
            .insert(header::ALLOW, HeaderValue::from_static("GET, HEAD"));
        response
    } else {
        match open_file(&artifacts.directory, path).await {
            Ok((file, meta)) => artifact_response(&method, &request_headers, file, &meta, digest),
            Err(error)
                if matches!(error.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) =>
            {
                failure(&method, StatusCode::NOT_FOUND, r#"{"error":"Not found"}"#)
            }
            Err(_) => failure(
                &method,
                StatusCode::INTERNAL_SERVER_ERROR,
                r#"{"error":"Could not read Grain artifact"}"#,
            ),
        }
    };
    let mut response = result;
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    if let Some(origin) = artifacts.allow_origin {
        headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
        headers.insert(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            HeaderValue::from_static("ETag"),
        );
    }
    response
}

fn fragment_digest(path: &str) -> Option<&str> {
    let (group, filename) = path.split_once('/')?;
    if !matches!(group, "packages" | "chunks") {
        return None;
    }
    let stem = filename.strip_suffix(".json")?;
    let (hash, length) = stem.split_once('-')?;
    (hash.len() == 16
        && hash
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
        && !length.is_empty()
        && length.bytes().all(|c| c.is_ascii_digit()))
    .then_some(stem)
}

async fn open_file(directory: &Path, path: &str) -> io::Result<(File, std::fs::Metadata)> {
    // Resolve both paths on every request so a replaced directory or symlink
    // is observed. Run the four filesystem operations on one blocking worker.
    let directory = directory.to_owned();
    let path = path.to_owned();
    task::spawn_blocking(move || {
        let directory = directory.canonicalize()?;
        let path = directory.join(path).canonicalize()?;
        if !path.starts_with(directory) {
            return Err(ErrorKind::NotFound.into());
        }
        let file = std::fs::File::open(path)?;
        let metadata = file.metadata()?;
        if !metadata.is_file() {
            return Err(ErrorKind::NotFound.into());
        }
        Ok((File::from_std(file), metadata))
    })
    .await?
}

fn artifact_response(
    method: &Method,
    request_headers: &HeaderMap,
    file: File,
    meta: &std::fs::Metadata,
    digest: Option<&str>,
) -> Response {
    let etag = digest.map(|digest| format!("\"{digest}\"")).or_else(|| {
        let modified = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
        Some(format!("W/\"{}-{}\"", modified.as_nanos(), meta.len()))
    });
    let is_not_modified = request_headers
        .get_all(header::IF_NONE_MATCH)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .map(str::trim)
        .any(|value| {
            value == "*"
                || etag
                    .as_deref()
                    .is_some_and(|tag| weak_value(value) == weak_value(tag))
        });
    let mut response = if is_not_modified {
        StatusCode::NOT_MODIFIED.into_response()
    } else if method == Method::HEAD || meta.len() == 0 {
        Body::empty().into_response()
    } else {
        // Each file read crosses the blocking pool. Fit most chunks in one
        // read and keep a fixed upper bound per stream for large indexes.
        let capacity = meta.len().min(128 * 1024) as usize;
        Body::from_stream(ReaderStream::with_capacity(file.take(meta.len()), capacity))
            .into_response()
    };
    let headers = response.headers_mut();
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static(if digest.is_some() {
            CACHE_IMMUTABLE
        } else {
            CACHE_MUTABLE
        }),
    );
    if let Some(etag) = etag.and_then(|etag| HeaderValue::from_str(&etag).ok()) {
        headers.insert(header::ETAG, etag);
    }
    if !is_not_modified {
        headers.insert(header::CONTENT_LENGTH, HeaderValue::from(meta.len()));
    }
    response
}

fn weak_value(value: &str) -> &str {
    value.strip_prefix("W/").unwrap_or(value)
}

fn failure(method: &Method, status: StatusCode, message: &'static str) -> Response {
    let body = if method == Method::HEAD {
        Body::empty()
    } else {
        Body::from(message)
    };
    (status, [(header::CACHE_CONTROL, "no-store")], body).into_response()
}
