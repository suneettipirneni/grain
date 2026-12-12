use crate::{config, options::SiteArgs};
use anyhow::Result;
use grain_site::{BuildOptions, Settings};
use std::path::PathBuf;

fn options(args: &SiteArgs, preview: bool) -> Result<BuildOptions> {
    let config = args.config.clone().or_else(|| {
        (args.directory.is_none() && PathBuf::from("grain.json").is_file())
            .then(|| PathBuf::from("grain.json"))
    });
    let mut settings = if let Some(path) = &config {
        config::site_settings(path)?
    } else {
        Settings::default()
    };
    let config_inputs = if let Some(path) = &config {
        config::site_config_inputs(path)?
    } else {
        Vec::new()
    };
    let mut watch_inputs = config
        .as_ref()
        .map(|path| config::site_watch_inputs(path))
        .transpose()?
        .unwrap_or_default();
    if let Some(directory) = &args.directory {
        settings.content = directory.clone();
    }
    if let Some(title) = &args.title {
        settings.title = title.clone();
    }
    if let Some(base) = &args.base {
        settings.base = base.clone();
    }
    if let Some(url) = &args.url {
        settings.url = Some(url.clone());
    }
    if preview {
        let key = grain_build::digest(
            settings
                .content
                .canonicalize()?
                .to_string_lossy()
                .as_bytes(),
        );
        settings.output = PathBuf::from(".grain/preview").join(&key[..16]);
    } else if let Some(output) = &args.output {
        settings.output = output.clone();
    }
    let cache = if args.no_cache {
        None
    } else {
        Some(args.cache_dir.clone().unwrap_or_else(|| {
            let key = grain_build::digest(
                format!(
                    "{}:{:?}:{}:{}",
                    settings.content.display(),
                    config_inputs.first(),
                    args.drafts,
                    preview
                )
                .as_bytes(),
            );
            PathBuf::from(".grain/cache").join(&key[..16])
        }))
    };
    if let Some(cache) = &cache {
        grain_build::validate_output(&settings.content, &settings.output)?;
        grain_build::prepare_cache(cache, &settings.content, &settings.output)?;
    }
    let (cached_inputs, watch_listings) = cache
        .as_ref()
        .map(|cache| config::site_cached_watch_inputs(cache))
        .unwrap_or_default();
    watch_inputs.extend(cached_inputs);
    Ok(BuildOptions {
        site: settings,
        drafts: args.drafts || preview,
        preview,
        config_inputs,
        watch_inputs,
        watch_listings,
        api: None,
        cache,
        jobs: args
            .jobs
            .map(usize::from)
            .unwrap_or_else(|| std::thread::available_parallelism().map_or(1, |n| n.get().min(4))),
    })
}

pub fn build(args: &SiteArgs, check: bool) -> Result<()> {
    let mut site = generate(&options(args, false)?)?;
    if !check {
        site.publish()?;
    }
    for diagnostic in &site.report.diagnostics {
        eprintln!("{diagnostic}");
    }
    if args.json {
        println!("{}", serde_json::to_string_pretty(&site.report)?);
    } else {
        let verb = if check { "Checked" } else { "Built" };
        println!(
            "{verb} {} pages · {} assets · {:.1} ms{}",
            site.report.pages,
            site.report.assets,
            site.report
                .stages_ms
                .get("total_before_publish")
                .copied()
                .unwrap_or(0.0)
                + site.report.stages_ms.get("publish").copied().unwrap_or(0.0),
            if check {
                String::new()
            } else {
                format!(" → {}", site.output.display())
            }
        );
        if args.explain {
            for task in &site.report.tasks {
                println!(
                    "{}: {}\n  inputs: {}",
                    task.id,
                    task.reason,
                    task.inputs.join(", ")
                );
            }
        }
    }
    Ok(())
}

pub fn dev(args: SiteArgs, port: u16) -> Result<()> {
    grain_site::serve_with(move || options(&args, true), generate, port)
}

fn generate(options: &BuildOptions) -> Result<grain_site::BuiltSite> {
    let start = std::time::Instant::now();
    let mut options = options.clone();
    let run = options
        .config_inputs
        .first()
        .map(|path| config::site_api_cached(path, &options))
        .transpose()?;
    if let Some(run) = &run {
        options.api = run.publication.clone();
    }
    let extraction = start.elapsed().as_secs_f64() * 1000.0;
    let mut site = grain_site::build(&options)?;
    site.report
        .stages_ms
        .insert("api_extract_link".into(), extraction);
    *site
        .report
        .stages_ms
        .get_mut("total_before_publish")
        .unwrap() += extraction;
    if let Some(run) = run {
        site.report.extractor_runs = run.runs;
        site.report.extraction_cache_hits = run.hit;
        site.report.tasks.insert(0, run.task.clone());
        let commit_start = std::time::Instant::now();
        if let Err(error) = run.commit() {
            site.report
                .diagnostics
                .push(format!("API cache write skipped: {error}"));
        }
        let elapsed = commit_start.elapsed().as_secs_f64() * 1000.0;
        site.report
            .stages_ms
            .insert("api_cache_write".into(), elapsed);
        *site
            .report
            .stages_ms
            .get_mut("total_before_publish")
            .unwrap() += elapsed;
    }
    Ok(site)
}
