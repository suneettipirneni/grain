use std::{path::PathBuf, str::FromStr};

use anyhow::{Context, Result, ensure};
use clap::{Args, Parser, Subcommand, ValueEnum};
use grain_model::{Ecosystem, PackageId, Release};
use grain_resolver::Manager;

pub const RUSTDOC_TOOLCHAIN: &str = "nightly-2026-08-21";

#[derive(Parser)]
#[command(
    name = "graindoc",
    version,
    about = "Extract, link, and review portable API documentation",
    after_help = "With no command, Graindoc runs the nearest graindoc.json in this directory or its parents, up to the Git root.",
    args_conflicts_with_subcommands = true
)]
pub struct Cli {
    #[command(flatten)]
    pub project: ProjectArgs,
    #[command(subcommand)]
    pub command: Option<Command>,
}

#[derive(Args)]
pub struct ProjectArgs {
    /// Use an explicit config instead of discovery. Repeat to run several.
    #[arg(short, long, value_name = "FILE")]
    pub config: Vec<PathBuf>,
    /// Select a project by directory, config path or unique short name. Repeatable.
    #[arg(long, value_name = "PROJECT")]
    pub filter: Vec<PathBuf>,
    /// List selected config paths without running extractors or writing outputs.
    #[arg(long, conflicts_with = "update")]
    pub list: bool,
    /// Print selected configs as JSON after inheritance and path resolution. Writes no outputs.
    #[arg(long, conflicts_with_all = ["list", "update"])]
    pub show_config: bool,
    /// Print one project's linked model as JSON without publishing configured outputs.
    #[arg(long, conflicts_with_all = ["list", "show_config", "update"])]
    pub print_model: bool,
    /// Approve changes to the configured API report baselines.
    #[arg(long)]
    pub update: bool,
}

#[derive(Subcommand)]
pub enum Command {
    /// Create a graindoc.json for a package, workspace or existing API model.
    Init(crate::init::InitArgs),
    /// List generated packages, browse exports or show declaration signatures.
    Inspect(crate::inspect::InspectArgs),
    /// Generate TypeScript autocomplete for package names and public export paths.
    Typegen(crate::inspect::typegen::TypegenArgs),
    /// Print the graindoc.json editor schema to standard output.
    Schema,
    /// Build a standalone Markdown documentation site.
    Build(SiteArgs),
    /// Preview Markdown documentation and rebuild when content changes.
    Dev {
        #[command(flatten)]
        site: SiteArgs,
        #[arg(long, default_value = "4173")]
        port: u16,
    },
    /// Validate Markdown pages, routes, includes, and local links without publishing.
    Check(SiteArgs),
    /// Run the nearest graindoc.json project (the default command).
    Run(ProjectArgs),
    /// Generate documentation for a package published on a registry.
    Registry(crate::registry::RegistryArgs),
    /// Extract the API of a Cargo library.
    Extract {
        #[command(flatten)]
        rust: RustArgs,
        /// Write a Graindoc API model. Defaults to standard output.
        #[arg(short, long)]
        output: Option<PathBuf>,
        /// Write Cargo's resolved dependency graph as a separate file.
        #[arg(long)]
        graph: Option<PathBuf>,
    },
    /// Extract a Python file, package directory or wheel without importing it.
    ExtractPython {
        source: PathBuf,
        #[arg(long)]
        name: String,
        #[arg(long, default_value = "0.0.0")]
        version: String,
        #[arg(short, long)]
        output: Option<PathBuf>,
    },
    /// Extract the API of a TypeScript declaration entry point.
    #[command(name = "extract-typescript")]
    ExtractTypescript {
        /// Include an external package in the model. Repeat for multiple packages.
        #[arg(long)]
        bundle: Vec<String>,
        #[arg(long, default_value = "package.json")]
        manifest: PathBuf,
        #[arg(long)]
        entry: Option<PathBuf>,
        #[arg(long)]
        tsconfig: Option<PathBuf>,
        /// Path to an alternate installation of the TypeScript compiler.
        #[arg(long)]
        typescript: Option<PathBuf>,
        #[arg(short, long)]
        output: Option<PathBuf>,
    },
    /// Read the graph described by a package manager's locked metadata.
    Resolve {
        #[arg(value_enum)]
        manager: ManagerArg,
        #[arg(default_value = ".")]
        root: PathBuf,
        #[arg(long)]
        unlocked: bool,
        #[arg(long)]
        offline: bool,
        #[arg(short, long)]
        output: Option<PathBuf>,
    },
    /// Link one or more API models using package dependencies.
    Link(LinkArgs),
    /// Roll up a TypeScript declaration entry point into a single declaration file.
    Rollup {
        #[arg(long, default_value = "package.json")]
        manifest: PathBuf,
        #[arg(long)]
        entry: Option<PathBuf>,
        #[arg(long)]
        tsconfig: Option<PathBuf>,
        #[arg(long)]
        typescript: Option<PathBuf>,
        #[arg(long, value_enum, default_value = "internal")]
        minimum: ReleaseArg,
        /// Inline a package or an npm scope pattern such as @scope/*.
        #[arg(long)]
        bundle: Vec<String>,
        #[arg(long)]
        omit_trimming_comments: bool,
        #[arg(short, long)]
        output: Option<PathBuf>,
    },
    /// Keep only declarations visible at the requested release tier.
    Trim {
        model: PathBuf,
        #[arg(long, value_enum, default_value = "public")]
        minimum: ReleaseArg,
        #[arg(long)]
        include_referenced: bool,
        #[arg(short, long)]
        output: Option<PathBuf>,
    },
    /// Split a linked model into an index and declaration chunks.
    Fragment {
        model: PathBuf,
        #[arg(short, long)]
        output: PathBuf,
    },
    /// Render a directory of linked Markdown package pages.
    Markdown {
        input: PathBuf,
        #[arg(short, long)]
        output: PathBuf,
        #[arg(long, value_enum, default_value = "public")]
        minimum: ReleaseArg,
    },
    /// Render a directory of DocFX Universal Reference YAML files.
    Yaml {
        input: PathBuf,
        #[arg(short, long)]
        output: PathBuf,
        #[arg(long, value_enum, default_value = "public")]
        minimum: ReleaseArg,
    },
    /// Write metadata describing the interchange format and doc syntax.
    Metadata {
        /// Write metadata for TypeScript documentation tools.
        #[arg(long)]
        tsdoc: bool,
        #[arg(short, long)]
        output: Option<PathBuf>,
    },
    /// Render or check a reviewable API report.
    Report {
        model: PathBuf,
        #[arg(long)]
        baseline: Option<PathBuf>,
        #[arg(long, requires = "baseline")]
        update: bool,
        #[arg(short, long)]
        output: Option<PathBuf>,
        #[arg(long, value_enum, default_value = "internal")]
        minimum: ReleaseArg,
        #[arg(long)]
        include_forgotten: bool,
        #[arg(long)]
        no_diagnostics: bool,
        /// JSON message routing and severity policy.
        #[arg(long)]
        messages: Option<PathBuf>,
    },
}

#[derive(Args, Clone)]
pub struct SiteArgs {
    /// Markdown directory. Defaults to docs, or site.content in the configuration.
    pub directory: Option<PathBuf>,
    #[arg(short, long)]
    pub config: Option<PathBuf>,
    #[arg(short, long)]
    pub output: Option<PathBuf>,
    #[arg(long)]
    pub title: Option<String>,
    #[arg(long)]
    pub base: Option<String>,
    /// Canonical origin for sitemap and canonical links (for example https://docs.example.com).
    #[arg(long)]
    pub url: Option<String>,
    /// Include draft pages in a production build. Preview always includes drafts.
    #[arg(long)]
    pub drafts: bool,
    /// Print task inputs and why each page was rebuilt.
    #[arg(long)]
    pub explain: bool,
    /// Print the build report as JSON.
    #[arg(long)]
    pub json: bool,
    /// Recompute all tasks without reading or writing persistent results.
    #[arg(long)]
    pub no_cache: bool,
    /// Disposable task cache location (defaults to .grain/cache/<project>).
    #[arg(long)]
    pub cache_dir: Option<PathBuf>,
    /// Maximum parallel page-render workers, from 1 to 32.
    #[arg(long, value_parser = clap::value_parser!(u8).range(1..=32))]
    pub jobs: Option<u8>,
}

#[derive(Args, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RustArgs {
    #[arg(long, default_value = "Cargo.toml")]
    #[serde(rename = "manifest")]
    pub manifest_path: PathBuf,
    #[arg(short, long)]
    pub package: Option<String>,
    #[arg(long, default_value = RUSTDOC_TOOLCHAIN)]
    pub toolchain: Option<String>,
    #[arg(long)]
    pub target: Option<String>,
    #[arg(long, value_delimiter = ',')]
    #[serde(default)]
    pub features: Vec<String>,
    #[arg(long, conflicts_with = "features")]
    #[serde(default)]
    pub all_features: bool,
    #[arg(long)]
    #[serde(default)]
    pub no_default_features: bool,
    #[arg(long)]
    #[serde(default)]
    pub unlocked: bool,
    /// Use an empty temporary Cargo target directory for this extraction.
    #[arg(long)]
    #[serde(default)]
    pub fresh: bool,
    #[arg(long)]
    #[serde(default)]
    pub offline: bool,
}

impl RustArgs {
    pub fn into_options(self) -> Result<grain_extractor_rust::RustOptions> {
        ensure!(
            !self.all_features || self.features.is_empty(),
            "configure features or all_features, not both"
        );
        Ok(grain_extractor_rust::RustOptions {
            cargo: grain_resolver::CargoOptions {
                manifest: self.manifest_path,
                toolchain: self
                    .toolchain
                    .or_else(|| Some(RUSTDOC_TOOLCHAIN.to_owned())),
                locked: !self.unlocked,
                offline: self.offline,
                features: self.features,
                all_features: self.all_features,
                no_default_features: self.no_default_features,
                target: self.target,
            },
            package: self.package,
            fresh: self.fresh,
        })
    }
}

#[derive(Args)]
pub struct LinkArgs {
    #[arg(required = true)]
    pub models: Vec<PathBuf>,
    #[arg(long = "graph")]
    pub graphs: Vec<PathBuf>,
    /// Use a companion project's dependency scope. Supply origin=project as exact package coordinates.
    #[arg(long)]
    pub scope: Vec<Scope>,
    /// JSON map of diagnostic codes to info, warning, error, or null.
    #[arg(long)]
    pub diagnostics: Option<PathBuf>,
    /// JSON message routing and severity policy.
    #[arg(long)]
    pub messages: Option<PathBuf>,
    #[arg(long)]
    pub deny_warnings: bool,
    #[arg(short, long)]
    pub output: Option<PathBuf>,
}

#[derive(Clone)]
pub struct Scope {
    pub origin: PackageId,
    pub project: PackageId,
}

impl FromStr for Scope {
    type Err = anyhow::Error;

    fn from_str(value: &str) -> Result<Self> {
        let (origin, project) = value
            .split_once('=')
            .context("expected origin=project package coordinates")?;
        Ok(Self {
            origin: package_id(origin)?,
            project: package_id(project)?,
        })
    }
}

fn package_id(value: &str) -> Result<PackageId> {
    let (ecosystem, coordinate) = value
        .split_once(':')
        .context("expected an ecosystem prefix")?;
    let (name, version) = coordinate
        .rsplit_once('@')
        .context("expected an exact package version")?;
    ensure!(
        !name.is_empty() && !version.is_empty(),
        "expected package name and version"
    );
    let ecosystem = match ecosystem {
        "cargo" => Ecosystem::Cargo,
        "npm" | "pnpm" => Ecosystem::Npm,
        "pypi" | "uv" => Ecosystem::Pypi,
        _ => Ecosystem::try_from(ecosystem.to_owned()).map_err(anyhow::Error::msg)?,
    };
    Ok(PackageId::new(ecosystem, name, version))
}

#[derive(Clone, Copy, ValueEnum)]
pub enum ManagerArg {
    Cargo,
    Npm,
    Pnpm,
    Uv,
}

impl From<ManagerArg> for Manager {
    fn from(value: ManagerArg) -> Self {
        match value {
            ManagerArg::Cargo => Self::Cargo,
            ManagerArg::Npm => Self::Npm,
            ManagerArg::Pnpm => Self::Pnpm,
            ManagerArg::Uv => Self::Uv,
        }
    }
}

#[derive(Clone, Copy, ValueEnum)]
pub enum ReleaseArg {
    Internal,
    Alpha,
    Beta,
    Public,
}

impl From<ReleaseArg> for Release {
    fn from(value: ReleaseArg) -> Self {
        match value {
            ReleaseArg::Internal => Self::Internal,
            ReleaseArg::Alpha => Self::Alpha,
            ReleaseArg::Beta => Self::Beta,
            ReleaseArg::Public => Self::Public,
        }
    }
}
