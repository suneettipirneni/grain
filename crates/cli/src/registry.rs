use std::path::PathBuf;

use anyhow::{Context, Result, ensure};
use clap::{Args, Subcommand, ValueEnum};
use grain_core::{Extractor, ReportOptions, link, model, render_report, trim_owned};
use grain_extractor_typescript::ResolutionMode;
use grain_model::Release;
use grain_registry::{NpmOptions, RegistryExtractor, RegistryPackage, RustRegistryOptions};

use crate::{
    files::{write, write_json},
    options::{RUSTDOC_TOOLCHAIN, ReleaseArg},
    outputs::render_documents,
};

#[derive(Args)]
pub struct RegistryArgs {
    #[command(subcommand)]
    source: Source,
    #[arg(long, value_enum, default_value = "json", global = true)]
    format: Format,
    /// Output file for JSON or report. Output directory for fragments, Markdown, or YAML.
    #[arg(short, long, global = true)]
    output: Option<PathBuf>,
    /// Optional output file with the package's resolved dependencies.
    #[arg(long, global = true)]
    graph: Option<PathBuf>,
    #[arg(long, value_enum, global = true)]
    minimum: Option<ReleaseArg>,
    #[arg(long, global = true, requires = "minimum")]
    include_referenced: bool,
    #[arg(long, global = true)]
    offline: bool,
}

#[derive(Subcommand)]
enum Source {
    /// Statically analyze Python declarations in a published PyPI wheel.
    #[command(alias = "pypi")]
    Pip {
        /// Distribution name, optionally pinned with ==version or @version.
        spec: String,
    },
    /// Read an installed npm release's published TypeScript declarations.
    #[command(alias = "pnpm")]
    Npm {
        /// Name with an optional version, range, or dist-tag.
        spec: String,
        /// Registry URL. Defaults to the npm configuration.
        #[arg(long)]
        registry: Option<String>,
        /// Try a verified direct download for eligible pinned public npm packages.
        /// Optionally supply trusted public registry metadata for that exact version.
        #[arg(long, num_args = 0..=1, require_equals = true, value_name = "METADATA_JSON")]
        public_tarball: Option<Option<PathBuf>>,
        /// Read configuration and scoped authentication from this .npmrc.
        #[arg(long)]
        npmrc: Option<PathBuf>,
        /// Path to a trusted TypeScript compiler installation.
        #[arg(long)]
        typescript: Option<PathBuf>,
        /// Package export such as ./core. Defaults to the root export.
        #[arg(long)]
        subpath: Option<String>,
        /// Use a specific declaration package, such as @types/lodash@4.17.
        #[arg(long)]
        types_package: Option<String>,
        /// Resolve ESM declarations, CommonJS declarations, or try both.
        #[arg(long, value_enum, default_value = "auto")]
        mode: Mode,
    },
    /// Import a crates.io release's published rustdoc JSON.
    #[command(alias = "crates-io")]
    Cargo {
        /// Crate name with an optional version. Defaults to the latest documented version.
        spec: String,
        /// Select the target triple used to document the crate.
        #[arg(long)]
        target: Option<String>,
        /// Base URL for docs.rs or a compatible mirror.
        #[arg(long, default_value = "https://docs.rs")]
        docs_url: String,
        /// Build from downloaded source. Cargo may run build scripts and proc macros.
        #[arg(long)]
        build: bool,
        #[arg(long, requires = "build")]
        toolchain: Option<String>,
    },
}

#[derive(Clone, Copy, ValueEnum)]
enum Format {
    Json,
    Fragments,
    /// Complete package metadata and declaration chunks for local server reads.
    LocalFragments,
    /// Private on-disk cache for the matching Graindoc registry server.
    RegistryCache,
    Markdown,
    Yaml,
    Report,
}

#[derive(Clone, Copy, ValueEnum)]
enum Mode {
    Auto,
    Import,
    Require,
}

pub fn run(args: RegistryArgs) -> Result<()> {
    let package = match args.source {
        Source::Pip { spec } => {
            ensure!(
                !args.offline,
                "pip requires network access. Use extract-python for a local wheel"
            );
            RegistryPackage::Pypi(spec)
        }
        Source::Npm {
            spec,
            registry,
            public_tarball,
            npmrc,
            typescript,
            subpath,
            types_package,
            mode,
        } => RegistryPackage::Npm(NpmOptions {
            spec,
            registry,
            public_tarball,
            npmrc,
            typescript,
            subpath,
            types_package,
            offline: args.offline,
            mode: match mode {
                Mode::Auto => ResolutionMode::Auto,
                Mode::Import => ResolutionMode::Import,
                Mode::Require => ResolutionMode::Require,
            },
        }),
        Source::Cargo {
            spec,
            target,
            docs_url,
            build,
            toolchain,
        } => {
            let (name, version) = spec
                .split_once('@')
                .map_or((spec.as_str(), None), |(name, version)| {
                    (name, Some(version.to_owned()))
                });
            RegistryPackage::Cargo(RustRegistryOptions {
                name: name.to_owned(),
                version,
                docs_url,
                target,
                build,
                build_toolchain: toolchain.unwrap_or_else(|| RUSTDOC_TOOLCHAIN.to_owned()),
                offline: args.offline,
            })
        }
    };
    if matches!(
        args.format,
        Format::Fragments
            | Format::LocalFragments
            | Format::RegistryCache
            | Format::Markdown
            | Format::Yaml
    ) {
        ensure!(
            args.output.is_some(),
            "--output is required for directory formats"
        );
    }
    if let (Some(graph), Some(output)) = (&args.graph, &args.output) {
        ensure!(
            graph != output,
            "graph and documentation output must be different paths"
        );
    }
    let acquire = grain_core::profile::phase("registry.acquire_extract");
    let extraction = RegistryExtractor.extract(&package)?;
    drop(acquire);
    let mut model = model(vec![extraction.package]);
    link(&mut model, &extraction.dependencies, &Default::default())?;
    let minimum = args.minimum.map(Into::into);
    match args.format {
        Format::Json | Format::Fragments | Format::LocalFragments | Format::RegistryCache => {
            if let Some(minimum) = minimum {
                let _phase = grain_core::profile::phase("registry.trim");
                model = trim_owned(model, minimum, args.include_referenced);
            }
            if matches!(args.format, Format::Json) {
                write_json(args.output.as_deref(), &model)?;
            } else {
                let directory = args
                    .output
                    .as_deref()
                    .context("fragments require --output")?;
                match args.format {
                    Format::LocalFragments => grain_core::write_local_fragments(&model, directory)?,
                    Format::RegistryCache => grain_core::write_registry_cache(&model, directory)?,
                    _ => grain_core::write_fragments(&model, directory)?,
                }
            }
        }
        Format::Report => {
            let report = render_report(
                &model,
                &ReportOptions {
                    minimum_release: minimum.unwrap_or(Release::Public),
                    ..ReportOptions::default()
                },
            );
            write(args.output.as_deref(), report.as_bytes())?;
        }
        Format::Markdown | Format::Yaml => {
            let output = args
                .output
                .as_deref()
                .context("directory outputs require --output")?;
            render_documents(
                &model,
                output,
                minimum.unwrap_or(Release::Public),
                matches!(args.format, Format::Yaml),
            )?;
        }
    }
    if let Some(path) = args.graph {
        write_json(Some(&path), &extraction.dependencies)?;
    }
    Ok(())
}
