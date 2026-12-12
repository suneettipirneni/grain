use crate::{BuildOptions, build};
use anyhow::{Context, Result};
use grain_build::{Artifacts, digest};
use percent_encoding::percent_decode_str;
use serde_json::json;
use std::{
    path::Path,
    sync::{Arc, RwLock},
    thread,
    time::Duration,
};
use tiny_http::{Header, Method, Response, Server, StatusCode};

struct Generation {
    artifacts: Artifacts,
    base: String,
    revision: u64,
    error: Option<String>,
    work: serde_json::Value,
}

/// The server reads an immutable in-memory generation while the worker builds the next one.
pub fn serve(load: impl Fn() -> Result<BuildOptions> + Send + 'static, port: u16) -> Result<()> {
    serve_with(load, build, port)
}

pub fn serve_with(
    load: impl Fn() -> Result<BuildOptions> + Send + 'static,
    generate: impl Fn(&BuildOptions) -> Result<crate::BuiltSite> + Send + 'static,
    port: u16,
) -> Result<()> {
    let options = load()?;
    let mut initial = generate(&options)?;
    initial.publish()?;
    let server = Server::http(("127.0.0.1", port))
        .map_err(|e| anyhow::anyhow!("start preview server: {e}"))?;
    eprintln!(
        "Grain preview: http://{}{}",
        server.server_addr(),
        initial.base
    );
    eprintln!(
        "Watching {} · Ctrl+C to stop",
        options.site.content.display()
    );
    let state = Arc::new(RwLock::new(Generation {
        work: work(&initial.report),
        artifacts: initial.artifacts,
        base: initial.base,
        revision: 1,
        error: None,
    }));
    let worker_state = state.clone();
    thread::spawn(move || {
        let mut previous = signature(&options).ok();
        loop {
            thread::sleep(Duration::from_millis(250));
            let current = load().and_then(|options| Ok((signature(&options)?, options)));
            match current {
                Ok((signature, next)) if previous.as_ref() != Some(&signature) => {
                    previous = Some(signature);
                    match generate(&next).and_then(|mut site| {
                        site.publish()?;
                        Ok(site)
                    }) {
                        Ok(site) => {
                            let mut state = worker_state.write().unwrap();
                            state.work = work(&site.report);
                            state.artifacts = site.artifacts;
                            state.base = site.base;
                            state.revision += 1;
                            state.error = None;
                            eprintln!("Rebuilt {} pages", site.report.pages);
                        }
                        Err(error) => {
                            eprintln!("Build failed: {error:#}");
                            worker_state.write().unwrap().error = Some(format!("{error:#}"));
                        }
                    }
                }
                Err(error) => {
                    let message = format!("{error:#}");
                    let mut state = worker_state.write().unwrap();
                    if state.error.as_ref() != Some(&message) {
                        eprintln!("Build failed: {message}");
                        state.error = Some(message);
                    }
                    previous = None;
                }
                _ => {}
            }
        }
    });
    for request in server.incoming_requests() {
        if request.method() != &Method::Get && request.method() != &Method::Head {
            let _ = request.respond(Response::empty(StatusCode(405)));
            continue;
        }
        let state = state.read().unwrap();
        let raw = request.url().split('?').next().unwrap_or("/").to_owned();
        let decoded = percent_decode_str(&raw).decode_utf8();
        let Ok(path) = decoded else {
            let _ = request.respond(Response::empty(400));
            continue;
        };
        if path == "/_grain/status" || path == format!("{}_grain/status", state.base) {
            let bytes = serde_json::to_vec(
                &json!({"revision":state.revision,"base":state.base,"error":state.error,"work":state.work}),
            )
            .unwrap();
            let _ = request.respond(
                Response::from_data(bytes)
                    .with_header(header("Content-Type", "application/json"))
                    .with_header(header("Cache-Control", "no-store")),
            );
            continue;
        }
        if state.base != "/" && (path == "/" || path == state.base.trim_end_matches('/')) {
            let _ =
                request.respond(Response::empty(302).with_header(header("Location", &state.base)));
            continue;
        }
        let relative = path.strip_prefix(&state.base);
        let candidate = relative.and_then(|p| {
            if p.contains('\\') || p.split('/').any(|s| s == ".." || s.starts_with('.')) {
                return None;
            }
            let file = if p.is_empty() || p.ends_with('/') {
                format!("{p}index.html")
            } else {
                p.to_owned()
            };
            Some(file)
        });
        if let Some(file) = &candidate
            && !file.ends_with('/')
            && !state.artifacts.contains_key(file)
            && state.artifacts.contains_key(&format!("{file}/index.html"))
        {
            let _ = request
                .respond(Response::empty(302).with_header(header("Location", &format!("{raw}/"))));
            continue;
        }
        let found = candidate
            .as_ref()
            .and_then(|p| state.artifacts.get(p).map(|data| (p.as_str(), data)));
        let (status, file, body) = if let Some((file, body)) = found {
            (200, file, body.clone())
        } else {
            (
                404,
                "404.html",
                state.artifacts.get("404.html").cloned().unwrap_or_default(),
            )
        };
        drop(state);
        let response = Response::from_data(body)
            .with_status_code(status)
            .with_header(header("Content-Type", mime(file)))
            .with_header(header("Cache-Control", "no-store"))
            .with_header(header("X-Content-Type-Options", "nosniff"));
        let _ = request.respond(response);
    }
    Ok(())
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name, value).unwrap()
}
fn mime(path: &str) -> &'static str {
    match Path::new(path)
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or("")
    {
        "html" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "mjs" | "js" => "text/javascript; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "woff2" => "font/woff2",
        "xml" => "application/xml",
        "pdf" => "application/pdf",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn signature(options: &BuildOptions) -> Result<String> {
    static MEMO: std::sync::OnceLock<std::sync::Mutex<grain_build::HashMemo>> =
        std::sync::OnceLock::new();
    let mut memo = MEMO.get_or_init(Default::default).lock().unwrap();
    let mut roots = vec![options.site.content.clone()];
    roots.extend(options.watch_inputs.clone());
    roots.extend(options.config_inputs.clone());
    let mut excluded = vec![grain_build::absolute(&options.site.output)?];
    if let Some(cache) = &options.cache {
        excluded.push(grain_build::absolute(cache)?);
    }
    let mut input =
        grain_build::snapshot_memo(&roots, &excluded, &mut memo).context("scan preview inputs")?;
    for path in &options.watch_listings {
        input.insert(
            format!("resolution:{}", path.display()),
            grain_build::directory_listing(path)?,
        );
    }
    Ok(digest(&serde_json::to_vec(&(
        input,
        &options.site,
        options.drafts,
    ))?))
}

fn work(report: &grain_build::Report) -> serde_json::Value {
    json!({"rendered_pages":report.rendered_pages,"reused_pages":report.reused_pages,"extractor_runs":report.extractor_runs,"extraction_cache_hits":report.extraction_cache_hits,"written_files":report.written_files})
}
