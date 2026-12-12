use super::{Config, doc_parsers, input::Batch, load};
use crate::{files::read, options::Scope, outputs::read_model};
use anyhow::{Context, Result, ensure};
use grain_core::{LinkOptions, link};
use grain_model::DependencyGraph;
use std::{
    collections::BTreeSet,
    path::{Path, PathBuf},
};

fn site_api(
    path: &Path,
) -> Result<(
    Option<grain_site::ApiPublication>,
    grain_core::ExtractionInputs,
)> {
    let config: Config = load::read_config(path)?;
    ensure!(
        config.input.is_none() || config.inputs.is_empty(),
        "configure input or inputs, not both"
    );
    let inputs = config
        .input
        .into_iter()
        .chain(config.inputs)
        .collect::<Vec<_>>();
    if inputs.is_empty() && config.models.is_empty() {
        ensure!(
            config.graphs.is_empty() && config.doc_parsers.is_empty(),
            "API graphs and parsers require inputs or models"
        );
        return Ok((None, Default::default()));
    }
    let Batch {mut model,mut graph,mut cache_inputs,..} = Batch::extract(inputs,path)
        .context("extract site APIs; install the configured Rust/TypeScript toolchain, or use pre-extracted models for compiler-free publishing")?;
    for path in config.models {
        model.packages.extend(read_model(&path)?.packages);
    }
    for path in config.graphs {
        graph
            .dependencies
            .extend(read::<DependencyGraph>(&path)?.dependencies);
    }
    if !config.doc_parsers.is_empty() {
        cache_inputs.uncacheable = Some("custom documentation parser has undeclared inputs".into());
    }
    let mut model = doc_parsers::apply(config.doc_parsers, model, &mut graph)?;
    graph.dependencies.sort();
    graph.dependencies.dedup();
    let mut link_options = LinkOptions {
        symbol_links: config.symbol_links,
        diagnostics: config.diagnostics,
        ..Default::default()
    };
    for scope in config.scopes {
        let scope: Scope = scope.parse()?;
        link_options
            .package_scopes
            .entry(scope.origin)
            .or_default()
            .push(scope.project);
    }
    link(&mut model, &graph, &link_options)?;
    config.messages.apply(&mut model);
    Ok((
        Some(grain_site::ApiPublication {
            model,
            graph,
            link_options,
        }),
        cache_inputs,
    ))
}

/// Watch configured source trees and artifacts, without invoking any compiler during polling.
pub(crate) fn site_watch_inputs(path: &Path) -> Result<Vec<PathBuf>> {
    let config: serde_json::Value = load::read_config(path)?;
    let mut paths = BTreeSet::new();
    for key in ["models", "graphs"] {
        for item in config[key].as_array().into_iter().flatten() {
            if let Some(path) = item.as_str() {
                paths.insert(PathBuf::from(path));
            }
        }
    }
    let inputs = config
        .get("input")
        .into_iter()
        .chain(config["inputs"].as_array().into_iter().flatten());
    for input in inputs {
        for key in ["manifest", "entry", "tsconfig"] {
            if let Some(value) = input[key].as_str() {
                let path = PathBuf::from(value);
                paths.insert(
                    path.parent()
                        .context("API input needs a parent")?
                        .to_owned(),
                );
            }
        }
        for key in ["root", "source"] {
            if let Some(root) = input[key].as_str() {
                paths.insert(root.into());
            }
        }
        for entry in input["entry_points"].as_array().into_iter().flatten() {
            if let Some(value) = entry["file"].as_str() {
                paths.insert(PathBuf::from(value));
            }
        }
    }
    for parser in config["doc_parsers"].as_array().into_iter().flatten() {
        if let Some(root) = parser["root"].as_str() {
            paths.insert(root.into());
        }
    }
    Ok(paths.into_iter().collect())
}

#[derive(serde::Serialize, serde::Deserialize)]
pub(crate) struct ApiCache {
    publication: Option<grain_site::ApiPublication>,
    declared: grain_core::ExtractionInputs,
}
pub(crate) struct ApiRun {
    pub publication: Option<grain_site::ApiPublication>,
    pub task: grain_build::Task,
    pub runs: usize,
    pub hit: usize,
    pending: Option<(grain_build::Cache, grain_build::Inputs, ApiCache)>,
}
impl ApiRun {
    pub fn commit(self) -> Result<()> {
        if let Some((cache, inputs, value)) = self.pending {
            cache.write("api:publication", inputs, &value)?;
        }
        Ok(())
    }
}

fn extraction_inputs(
    path: &Path,
    value: &serde_json::Value,
    declared: &grain_core::ExtractionInputs,
    options: &grain_site::BuildOptions,
) -> Result<grain_build::Inputs> {
    let mut configuration = value.clone();
    let object = configuration
        .as_object_mut()
        .context("site config object")?;
    object.remove("site");
    object.remove("outputs");
    let mut roots = site_watch_inputs(path)?;
    roots.extend(declared.paths.clone());
    // Configuration/dependency discovery can change even when no existing source file changes.
    let mut resolution = grain_build::Inputs::new();
    let parents: BTreeSet<_> = roots
        .iter()
        .flat_map(|root| root.parent().into_iter().flat_map(|p| p.ancestors()))
        .map(Path::to_owned)
        .collect();
    for parent in parents {
        for name in [
            "Cargo.lock",
            "Cargo.toml",
            "rust-toolchain.toml",
            "rust-toolchain",
            "package.json",
            "pnpm-lock.yaml",
            "pnpm-workspace.yaml",
            "package-lock.json",
            "yarn.lock",
            "tsconfig.json",
            "tsdoc.json",
            ".npmrc",
            ".cargo/config.toml",
            ".cargo/config",
        ] {
            roots.push(parent.join(name));
        }
        let modules = parent.join("node_modules");
        resolution.insert(
            format!("resolution:{}", modules.display()),
            grain_build::directory_listing(&modules)?,
        );
    }
    if let Some(home) = std::env::var_os("CARGO_HOME") {
        let root = PathBuf::from(home);
        roots.extend([root.join("config"), root.join("config.toml")]);
    }
    let mut excluded = vec![
        grain_build::absolute(&options.site.content)?,
        grain_build::absolute(&options.site.output)?,
    ];
    if let Some(cache) = &options.cache {
        excluded.push(grain_build::absolute(cache)?);
    }
    excluded.extend(options.config_inputs.iter().cloned());
    // Explicit adapter files inside docs are still inputs (e.g. a configured declaration entry).
    let has_sources =
        value.get("input").is_some() || value["inputs"].as_array().is_some_and(|v| !v.is_empty());
    if has_sources {
        for name in ["node", "cargo", "rustc", "rustup"] {
            if let Some(path) = std::env::var_os("PATH")
                .into_iter()
                .flat_map(|p| std::env::split_paths(&p).collect::<Vec<_>>())
                .map(|p| p.join(name))
                .find(|p| p.is_file())
            {
                roots.push(path);
            }
        }
    }
    let memo_cache = options
        .cache
        .as_ref()
        .map(|p| grain_build::Cache::new(p.join("fingerprints")));
    let mut memo = memo_cache
        .as_ref()
        .and_then(|c| c.previous::<grain_build::HashMemo>("files"))
        .unwrap_or_default();
    let mut inputs = grain_build::snapshot_memo(&roots, &excluded, &mut memo)?;
    if let Some(cache) = memo_cache {
        let _ = cache.write("files", Default::default(), &memo);
    }
    inputs.extend(resolution);
    inputs.insert(
        "api:configuration".into(),
        grain_build::digest(&serde_json::to_vec(&configuration)?),
    );
    inputs.insert(
        "api:engine".into(),
        grain_build::engine_fingerprint().into(),
    );
    let has_sources =
        value.get("input").is_some() || value["inputs"].as_array().is_some_and(|v| !v.is_empty());
    if has_sources {
        let environment: std::collections::BTreeMap<_, _> = std::env::vars_os()
            .map(|(k, v)| {
                (
                    k.to_string_lossy().into_owned(),
                    v.to_string_lossy().into_owned(),
                )
            })
            .collect();
        inputs.insert(
            "api:environment".into(),
            grain_build::digest(&serde_json::to_vec(&environment)?),
        );
    }
    Ok(inputs)
}

pub(crate) fn site_api_cached(path: &Path, options: &grain_site::BuildOptions) -> Result<ApiRun> {
    let value: serde_json::Value = load::read_config(path)?;
    let runs =
        usize::from(value.get("input").is_some()) + value["inputs"].as_array().map_or(0, Vec::len);
    if options.cache.is_none() {
        let (publication, _) = site_api(path)?;
        return Ok(ApiRun {
            publication,
            task: grain_build::Task {
                id: "api:publication".into(),
                inputs: vec!["api:configuration".into()],
                outputs: vec!["site:api".into()],
                fingerprint: String::new(),
                reason: "executed: cache disabled".into(),
            },
            runs,
            hit: 0,
            pending: None,
        });
    }
    let cache = options
        .cache
        .as_ref()
        .map(|p| grain_build::Cache::new(p.join("api")));
    let previous = cache
        .as_ref()
        .and_then(|c| c.previous::<ApiCache>("api:publication"));
    let declared = previous
        .as_ref()
        .map(|p| p.declared.clone())
        .unwrap_or_default();
    let mut inputs = extraction_inputs(path, &value, &declared, options)?;
    let mut reason = "executed: cache disabled".to_owned();
    if let Some(cache) = &cache {
        let found = cache.read::<ApiCache>("api:publication", &inputs);
        reason = found.reason;
        if let Some(previous) = found.value
            && previous.declared.uncacheable.is_none()
        {
            return Ok(ApiRun {
                publication: previous.publication,
                task: grain_build::Task {
                    id: "api:publication".into(),
                    inputs: inputs.keys().cloned().collect(),
                    outputs: vec!["site:api".into()],
                    fingerprint: grain_build::digest(&serde_json::to_vec(&inputs)?),
                    reason,
                },
                runs: 0,
                hit: 1,
                pending: None,
            });
        }
    }
    let before = inputs.clone();
    let (publication, mut declared) = site_api(path)?;
    let after = extraction_inputs(
        path,
        &value,
        &previous
            .as_ref()
            .map(|p| p.declared.clone())
            .unwrap_or_default(),
        options,
    )?;
    anyhow::ensure!(
        before == after,
        "API inputs changed during extraction; retry the build"
    );
    inputs = extraction_inputs(path, &value, &declared, options)?;
    if runs > 0 {
        // Macro includes and redirected Rust modules can read outside the declared package boundary.
        // Until adapters report those reads precisely, rerun them rather than promise a cache hit.
        let rust_roots: Vec<_> = declared
            .paths
            .iter()
            .filter(|p| p.join("Cargo.toml").is_file())
            .collect();
        for filename in inputs.keys().filter(|p| {
            p.ends_with(".rs") && rust_roots.iter().any(|root| Path::new(p).starts_with(root))
        }) {
            if let Ok(text) = std::fs::read_to_string(filename) {
                let text: String = text.chars().filter(|c| !c.is_whitespace()).collect();
                if [
                    "include!",
                    "include_str!",
                    "include_bytes!",
                    "#[path",
                    "#[cfg_attr",
                ]
                .iter()
                .any(|s| text.contains(s))
                {
                    declared.uncacheable = Some(
                        "Rust includes or redirected modules need compiler input declarations"
                            .into(),
                    );
                    break;
                }
            }
        }
    }
    if runs > 0
        && [
            "NODE_OPTIONS",
            "RUSTC_WRAPPER",
            "RUSTC_WORKSPACE_WRAPPER",
            "RUSTC",
            "RUSTDOC",
        ]
        .iter()
        .any(|name| std::env::var_os(name).is_some_and(|v| !v.is_empty()))
    {
        declared.uncacheable = Some("custom compiler/runtime hooks have undeclared inputs".into());
    }
    let content = grain_build::absolute(&options.site.content)?;
    if declared.paths.iter().any(|p| p.starts_with(&content)) {
        declared.uncacheable =
            Some("API source inputs overlap the authored content directory".into());
    }
    if let Some(why) = &declared.uncacheable {
        reason = format!("executed: {why}");
    }
    let task = grain_build::Task {
        id: "api:publication".into(),
        inputs: inputs.keys().cloned().collect(),
        outputs: vec!["site:api".into()],
        fingerprint: grain_build::digest(&serde_json::to_vec(&inputs)?),
        reason,
    };
    let pending = cache.map(|cache| {
        (
            cache,
            inputs,
            ApiCache {
                publication: publication.clone(),
                declared,
            },
        )
    });
    Ok(ApiRun {
        publication,
        task,
        runs,
        hit: 0,
        pending,
    })
}

pub(crate) fn site_cached_watch_inputs(cache: &Path) -> (Vec<PathBuf>, Vec<PathBuf>) {
    let cache = grain_build::Cache::new(cache.join("api"));
    let mut paths = cache
        .previous::<ApiCache>("api:publication")
        .map(|p| p.declared.paths)
        .unwrap_or_default();
    let mut listings = Vec::new();
    if let Some(inputs) = cache.inputs("api:publication") {
        for path in inputs.keys() {
            if let Some(path) = path.strip_prefix("resolution:") {
                listings.push(PathBuf::from(path));
            } else if Path::new(path).is_absolute() {
                paths.push(PathBuf::from(path));
            }
        }
    }
    (paths, listings)
}
