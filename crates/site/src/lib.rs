//! Standalone static documentation publishing.
mod api;
mod code;
mod incremental;
mod preview;
mod render;
pub use api::{ApiPublication, ApiSettings};

use anyhow::{Result, bail, ensure};
use grain_build::{Artifacts, Report, Task, digest};
use grain_content::{base_path, discover_with_empty, slash, url_path};
use minijinja::{Environment, context};
pub use preview::{serve, serve_with};
pub use render::Diagnostic;
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, fs, path::PathBuf, time::Instant};

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct Settings {
    pub title: String,
    pub content: PathBuf,
    pub output: PathBuf,
    pub base: String,
    pub url: Option<String>,
    pub api: ApiSettings,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            title: "Documentation".into(),
            content: "docs".into(),
            output: "dist/docs".into(),
            base: "/".into(),
            url: None,
            api: ApiSettings::default(),
        }
    }
}

#[derive(Clone)]
pub struct BuildOptions {
    pub site: Settings,
    pub drafts: bool,
    pub preview: bool,
    pub config_inputs: Vec<PathBuf>,
    pub watch_inputs: Vec<PathBuf>,
    pub watch_listings: Vec<PathBuf>,
    pub api: Option<ApiPublication>,
    /// Disposable cache outside content and output; None forces a clean computation.
    pub cache: Option<PathBuf>,
    pub jobs: usize,
}

pub struct BuiltSite {
    pub artifacts: Artifacts,
    pub report: Report,
    pub output: PathBuf,
    pub base: String,
}

impl BuiltSite {
    pub fn publish(&mut self) -> Result<()> {
        let start = Instant::now();
        let stats = grain_build::publish(&self.output, &self.artifacts)?;
        self.report.written_files = stats.written;
        self.report.reused_files = stats.reused;
        self.report.removed_files = stats.removed;
        self.report
            .stages_ms
            .insert("publish".into(), start.elapsed().as_secs_f64() * 1000.0);
        Ok(())
    }
}

#[derive(Clone, Serialize)]
struct NavItem {
    title: String,
    url: String,
    active: bool,
    group: bool,
}

pub fn build(options: &BuildOptions) -> Result<BuiltSite> {
    let total = Instant::now();
    let base = base_path(&options.site.base)?;
    ensure!(
        !options.site.title.trim().is_empty(),
        "site title must not be empty"
    );
    if let Some(url) = &options.site.url {
        let parsed = url::Url::parse(url)?;
        ensure!(
            matches!(parsed.scheme(), "https" | "http")
                && parsed.host_str().is_some()
                && parsed.path() == "/"
                && parsed.query().is_none()
                && parsed.fragment().is_none()
                && parsed.username().is_empty()
                && parsed.password().is_none()
                && !url.chars().any(char::is_whitespace),
            "site.url must be an HTTP(S) origin, such as https://docs.example.com; use site.base for a path"
        );
    }
    let output = grain_build::validate_output(&options.site.content, &options.site.output)?;
    if let Some(cache) = &options.cache {
        grain_build::prepare_cache(cache, &options.site.content, &output)?;
    }
    let mut content =
        discover_with_empty(&options.site.content, options.drafts, options.api.is_some())?;
    let api = options
        .api
        .as_ref()
        .map(|publication| api::ApiIndex::new(publication, &options.site.api, &base))
        .transpose()?;
    if let Some(api) = &api {
        let mut routes = content
            .documents
            .iter()
            .map(|d| d.route.clone())
            .collect::<std::collections::BTreeSet<_>>();
        let mut ids = content
            .documents
            .iter()
            .map(|d| d.id.clone())
            .collect::<std::collections::BTreeSet<_>>();
        for doc in api.documents() {
            ensure!(
                routes.insert(doc.route.clone()),
                "API and authored page route collision: {}",
                doc.route
            );
            ensure!(
                ids.insert(doc.id.clone()),
                "API and authored document identity collision: {}",
                doc.id
            );
            content.documents.push(doc);
        }
    }
    let mut report = Report {
        pages: content.documents.len(),
        assets: content.assets.len(),
        ..Default::default()
    };
    report
        .stages_ms
        .insert("content".into(), total.elapsed().as_secs_f64() * 1000.0);
    let mut artifacts = Artifacts::new();
    let mut env = Environment::new();
    env.add_template("page.html", include_str!("../assets/page.html"))?;
    let template = env.get_template("page.html")?;
    let start = Instant::now();
    let cache = options
        .cache
        .as_ref()
        .map(|p| grain_build::Cache::new(p.join("pages")));
    let mut jobs = Vec::new();
    let mut search = Vec::new();
    let mut page_urls = Vec::new();
    let has_index = content.documents.iter().any(|d| d.route == "/");
    let config_inputs: Vec<_> = options.config_inputs.iter().map(|p| slash(p)).collect();
    let mut fingerprints: BTreeMap<_, _> = content
        .sources
        .iter()
        .map(|p| Ok((slash(p), digest(&fs::read(content.root.join(p))?))))
        .collect::<Result<_>>()?;
    if let Some(publication) = &options.api {
        fingerprints.insert(
            "site:api".into(),
            digest(&serde_json::to_vec(&(
                &publication.model,
                &publication.graph,
            ))?),
        );
    }
    let settings_fingerprint = incremental::fingerprint(&(
        &options.site.title,
        &base,
        &options.site.url,
        &options.site.api,
        options.preview,
        options.drafts,
        grain_build::engine_fingerprint(),
    ))?;
    let routes_fingerprint = incremental::fingerprint(&(
        content
            .documents
            .iter()
            .map(|d| {
                (
                    &d.id,
                    &d.route,
                    &d.source,
                    d.headings.iter().map(|h| &h.id).collect::<Vec<_>>(),
                )
            })
            .collect::<Vec<_>>(),
        &content.assets,
    ))?;
    let mut dependencies = grain_build::Inputs::new();
    for doc in &content.documents {
        dependencies.insert(doc.id.clone(), incremental::fingerprint(doc)?);
    }
    if let Some(api) = &api {
        dependencies.extend(api.fingerprints()?);
    }
    let resolution_fingerprint = options
        .api
        .as_ref()
        .map(|a| {
            incremental::fingerprint(&(
                &a.graph,
                &a.link_options,
                a.model
                    .packages
                    .iter()
                    .map(|p| (&p.id, &p.exports))
                    .collect::<Vec<_>>(),
            ))
        })
        .transpose()?
        .unwrap_or_default();
    let mut navigation_cache = BTreeMap::new();
    for doc in &content.documents {
        let api_context = api.as_ref().and_then(|index| index.context(&doc.id));
        let api_package_url = api_context.and_then(|page| page.owner).map(|p| {
            &api.as_ref().unwrap().package_routes[&api.as_ref().unwrap().model.packages[p].id]
        });
        let url = format!("{base}{}", url_path(doc.route.trim_start_matches('/')));
        let file = format!("{}index.html", doc.route.trim_start_matches('/'));
        let parent = format!(
            "{}:{:?}",
            slash(doc.source.parent().unwrap()),
            api_context.and_then(|p| p.owner)
        );
        let common = navigation_cache.entry(parent.clone()).or_insert_with(|| {
            let mut items = Vec::new();
            if !has_index {
                items.push(NavItem {
                    title: "Overview".into(),
                    url: base.clone(),
                    active: false,
                    group: false,
                });
            }
            for other in content
                .documents
                .iter()
                .filter(|d| {
                    if let Some(index) = &api
                        && let Some(page) = index.context(&d.id)
                    {
                        page.symbol.is_none()
                            || api_context.is_some_and(|current| {
                                current.owner == page.owner && index.top_level(page)
                            })
                    } else {
                        d.source.parent() == doc.source.parent()
                            || d.source.parent().is_some_and(|p| p.as_os_str().is_empty())
                            || d.source.file_stem().is_some_and(|s| s == "index")
                    }
                })
                .take(80)
            {
                items.push(NavItem {
                    title: api
                        .as_ref()
                        .and_then(|index| index.context(&other.id))
                        .map(|p| p.label())
                        .unwrap_or_else(|| other.title.clone()),
                    url: format!("{base}{}", url_path(other.route.trim_start_matches('/'))),
                    active: false,
                    group: false,
                });
            }
            // Small sites can expose every page; larger ones keep the reading rail bounded.
            if content.documents.len() <= 30 {
                items.clear();
                for other in &content.documents {
                    items.push(NavItem {
                        title: api
                            .as_ref()
                            .and_then(|index| index.context(&other.id))
                            .map(|p| p.label())
                            .unwrap_or_else(|| other.title.clone()),
                        url: format!("{base}{}", url_path(other.route.trim_start_matches('/'))),
                        active: false,
                        group: false,
                    });
                }
            }
            items
        });
        let mut navigation = common.clone();
        if let (Some(index), Some(page)) = (&api, api_context) {
            for local in index.local_navigation(page) {
                if !navigation.iter().any(|n| n.url == local.url) {
                    navigation.push(NavItem {
                        title: local.label(),
                        url: local.url.clone(),
                        active: false,
                        group: false,
                    });
                }
            }
        }
        if !navigation.iter().any(|n| n.url == url) {
            navigation.push(NavItem {
                title: api_context
                    .map(|p| p.label())
                    .unwrap_or_else(|| doc.title.clone()),
                url: url.clone(),
                active: false,
                group: false,
            });
        }
        for item in &mut navigation {
            item.active = item.url == url;
        }
        if navigation.len() < content.documents.len() {
            navigation.push(NavItem {
                title: format!("All pages ({})", content.documents.len()),
                url: format!("{base}_grain/pages.html"),
                active: false,
                group: false,
            });
        }
        let canonical = options
            .site
            .url
            .as_ref()
            .map(|root| format!("{}{}", root.trim_end_matches('/'), url));
        let mut inputs = grain_build::Inputs::from([
            ("page:content".into(), incremental::fingerprint(doc)?),
            (
                "site:settings-and-engine".into(),
                settings_fingerprint.clone(),
            ),
            ("site:routes-and-anchors".into(), routes_fingerprint.clone()),
            (
                "site:navigation".into(),
                incremental::fingerprint(&navigation)?,
            ),
            ("site:resolution".into(), resolution_fingerprint.clone()),
        ]);
        for input in &doc.dependencies {
            if input != "site:api" {
                inputs.insert(
                    input.clone(),
                    fingerprints.get(input).cloned().unwrap_or_default(),
                );
            }
        }
        if let Some(api) = &api {
            inputs.extend(api.page_inputs(&doc.id, &dependencies));
        }
        let (cached, reason) = (None, String::new());
        jobs.push(incremental::Job {
            doc,
            api_context,
            navigation,
            canonical,
            package_url: api_package_url.cloned(),
            file,
            inputs,
            reason,
            cached,
        });
        search.push(serde_json::json!({ "id": doc.id, "title": api_context.map(|p|p.label()).unwrap_or_else(||doc.title.clone()), "kind":api_context.map(|p|p.kind.as_str()).unwrap_or("guide"), "package":api_context.map(|p|p.package.as_str()).unwrap_or(""), "description":doc.meta.description.as_deref().unwrap_or(""), "url":url, "headings":doc.headings.iter().map(|h|h.text.as_str()).collect::<Vec<_>>().join(" "), "text":doc.text }));
        page_urls.push(url);
    }
    incremental::lookup_jobs(
        &mut jobs,
        cache.as_ref(),
        &dependencies,
        options.jobs.clamp(1, 32),
    );
    report.workers = options
        .jobs
        .clamp(1, 32)
        .min(jobs.iter().filter(|j| j.cached.is_none()).count());
    let results = incremental::render_jobs(
        &jobs,
        &content,
        api.as_ref(),
        &base,
        options,
        &template,
        report.workers,
    )?;
    let diagnostics: Vec<_> = results.iter().flat_map(|(_, d)| d).collect();
    if !diagnostics.is_empty() {
        bail!(
            "{} documentation link error(s):\n{}",
            diagnostics.len(),
            diagnostics
                .iter()
                .map(|d| format!("{}:{}: {} [{}]", d.path, d.line, d.message, d.code))
                .collect::<Vec<_>>()
                .join("\n")
        );
    }
    let mut pending_cache = Vec::new();
    for (mut job, (result, _)) in jobs.into_iter().zip(results) {
        if job.cached.is_some() {
            report.reused_pages += 1;
        } else {
            report.rendered_pages += 1;
        }
        // Replace old reference edges after edits, including removal of a formerly invalid target.
        job.inputs.retain(|key, _| !key.starts_with("reference:"));
        incremental::dependencies(&mut job.inputs, &result.references, &dependencies);
        report.tasks.push(Task {
            id: job.doc.id.clone(),
            inputs: job.inputs.keys().cloned().collect(),
            outputs: vec![job.file.clone()],
            fingerprint: incremental::fingerprint(&job.inputs)?,
            reason: job.reason,
        });
        insert(&mut artifacts, job.file, result.html.as_bytes().to_vec())?;
        if job.cached.is_none() {
            pending_cache.push((job.doc.id.clone(), job.inputs, result));
        }
    }
    for (file, title, body) in [
        (
            "404.html",
            "Page not found",
            format!(
                "<p>This page could not be found.</p><p><a href=\"{}\">Return to documentation</a></p>",
                render::escape(&base)
            ),
        ),
        (
            "index.html",
            options.site.title.as_str(),
            format!(
                "<p>Explore the documentation.</p><ul>{}</ul>",
                content
                    .documents
                    .iter()
                    .map(|d| format!(
                        "<li><a href=\"{}{}\">{}</a></li>",
                        render::escape(&base),
                        render::escape(&url_path(d.route.trim_start_matches('/'))),
                        render::escape(&d.title)
                    ))
                    .collect::<String>()
            ),
        ),
        (
            "_grain/pages.html",
            "All pages",
            format!(
                "<ul>{}</ul>",
                content
                    .documents
                    .iter()
                    .map(|d| format!(
                        "<li><a href=\"{}{}\">{}</a></li>",
                        render::escape(&base),
                        render::escape(&url_path(d.route.trim_start_matches('/'))),
                        render::escape(&d.title)
                    ))
                    .collect::<String>()
            ),
        ),
    ] {
        if file == "index.html" && has_index {
            continue;
        }
        let navigation: Vec<_> = content
            .documents
            .iter()
            .take(80)
            .map(|d| NavItem {
                title: d.title.clone(),
                url: format!("{base}{}", url_path(d.route.trim_start_matches('/'))),
                active: false,
                group: false,
            })
            .collect();
        let html = template.render(context!{title, site_title => options.site.title, base => base, body, navigation, preview => options.preview})?;
        insert(&mut artifacts, file.into(), html.into_bytes())?;
        if file == "index.html" {
            page_urls.push(base.clone());
        }
    }
    report
        .stages_ms
        .insert("render".into(), start.elapsed().as_secs_f64() * 1000.0);
    let start = Instant::now();
    if let Some(api) = &api {
        insert(
            &mut artifacts,
            "_grain/api-routes.json".into(),
            serde_json::to_vec(&api.pages.values().collect::<Vec<_>>())?,
        )?;
        for package in &api.model.packages {
            for diagnostic in &package.diagnostics {
                let location = diagnostic
                    .source
                    .as_ref()
                    .map(|s| format!("{}:{}", s.file, s.start[0]))
                    .unwrap_or_else(|| package.id.coordinate());
                let message = format!("{location}: {} [{}]", diagnostic.message, diagnostic.code);
                ensure!(
                    diagnostic.severity != grain_model::Severity::Error,
                    "{message}"
                );
                report.diagnostics.push(message);
            }
        }
    }
    insert(
        &mut artifacts,
        "_grain/search.json".into(),
        serde_json::to_vec(&search)?,
    )?;
    for (path, bytes) in bundled_assets() {
        insert(&mut artifacts, format!("_grain/{path}"), bytes.to_vec())?;
    }
    for asset in &content.assets {
        insert(
            &mut artifacts,
            slash(asset),
            fs::read(content.root.join(asset))?,
        )?;
    }
    if let Some(url) = &options.site.url {
        page_urls.sort();
        let xml = format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">{}</urlset>\n",
            page_urls
                .iter()
                .map(|path| format!(
                    "<url><loc>{}{}</loc></url>",
                    render::escape(url.trim_end_matches('/')),
                    render::escape(path)
                ))
                .collect::<String>()
        );
        insert(&mut artifacts, "sitemap.xml".into(), xml.into_bytes())?;
    }
    let mut stable_tasks = report.tasks.clone();
    for task in &mut stable_tasks {
        task.reason = "validated publication task".into();
    }
    let mut reverse = BTreeMap::<String, Vec<String>>::new();
    for task in &stable_tasks {
        for input in &task.inputs {
            reverse
                .entry(input.clone())
                .or_default()
                .push(task.id.clone());
        }
    }
    let graph = serde_json::json!({"format_version":2,"tasks":stable_tasks,"reverse_dependencies":reverse,"source_fingerprints":fingerprints,"config_inputs":config_inputs});
    insert(
        &mut artifacts,
        ".grain-build.json".into(),
        serde_json::to_vec_pretty(&graph)?,
    )?;
    report.stages_ms.insert(
        "assets_search".into(),
        start.elapsed().as_secs_f64() * 1000.0,
    );
    report.bytes = artifacts.values().map(Vec::len).sum();
    let cache_start = Instant::now();
    // A failed generation never commits successful-looking page cache entries.
    if let Some(cache) = cache {
        for (id, inputs, result) in pending_cache {
            if let Err(error) = cache.write(&id, inputs, &result) {
                report
                    .diagnostics
                    .push(format!("cache write skipped: {error}"));
            }
        }
    }
    report.stages_ms.insert(
        "page_cache_write".into(),
        cache_start.elapsed().as_secs_f64() * 1000.0,
    );
    report.stages_ms.insert(
        "total_before_publish".into(),
        total.elapsed().as_secs_f64() * 1000.0,
    );
    Ok(BuiltSite {
        artifacts,
        report,
        output,
        base,
    })
}

fn insert(artifacts: &mut Artifacts, path: String, bytes: Vec<u8>) -> Result<()> {
    ensure!(
        grain_build::valid_artifact(&path),
        "invalid output path {path}"
    );
    ensure!(
        artifacts.insert(path.clone(), bytes).is_none(),
        "output collision at {path}"
    );
    Ok(())
}

fn bundled_assets() -> Vec<(&'static str, &'static [u8])> {
    vec![
        (
            "lucide.LICENSE",
            include_bytes!("../assets/vendor/lucide.LICENSE"),
        ),
        ("theme.css", include_bytes!("../assets/theme.css")),
        ("app.mjs", include_bytes!("../assets/app.mjs")),
        ("search.mjs", include_bytes!("../assets/search.mjs")),
        (
            "search-worker.mjs",
            include_bytes!("../assets/search-worker.mjs"),
        ),
        (
            "minisearch.mjs",
            include_bytes!("../assets/vendor/minisearch.mjs"),
        ),
        (
            "minisearch.LICENSE",
            include_bytes!("../assets/vendor/minisearch.LICENSE"),
        ),
        (
            "inter-latin.woff2",
            include_bytes!("../assets/vendor/inter-latin.woff2"),
        ),
        (
            "inter.LICENSE",
            include_bytes!("../assets/vendor/inter.LICENSE"),
        ),
    ]
}
