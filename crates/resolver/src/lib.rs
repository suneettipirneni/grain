//! Read dependency graphs from package manager metadata without installing packages.

mod cargo;
mod javascript;
mod uv;
mod workspace;

use std::process::Command;

use anyhow::{Context, Result, bail};
use grain_core::{PackageResolver, ResolverProject};
use grain_model::{Dependency, DependencyGraph};
use serde_json::Value;

pub use cargo::{CargoMetadata, CargoOptions, CargoPackage, CargoResolver};
pub use workspace::{JavascriptWorkspace, WorkspaceManager};

#[derive(Clone, Copy, Debug)]
pub enum Manager {
    Cargo,
    Npm,
    Pnpm,
    Uv,
}

impl PackageResolver for Manager {
    type Options = ResolverProject;

    fn resolve(&self, project: &ResolverProject) -> Result<DependencyGraph> {
        match self {
            Self::Cargo => {
                let metadata = CargoResolver::query(&CargoOptions {
                    manifest: project.root.join("Cargo.toml"),
                    locked: project.locked,
                    offline: project.offline,
                    ..CargoOptions::default()
                })?;
                metadata.graph()
            }
            Self::Npm => javascript::npm(project),
            Self::Pnpm => javascript::pnpm(project),
            Self::Uv => uv::resolve(project),
        }
    }
}

fn command_output(command: &mut Command) -> Result<Vec<u8>> {
    let output = command
        .output()
        .with_context(|| format!("run {command:?}"))?;
    if !output.status.success() {
        bail!(
            "command {command:?} failed ({}): {}",
            output.status,
            String::from_utf8_lossy(&output.stderr).trim()
        );
    }
    Ok(output.stdout)
}

fn read_json(command: &mut Command) -> Result<Value> {
    serde_json::from_slice(&command_output(command)?)
        .with_context(|| format!("read JSON from {command:?}"))
}

fn graph(mut dependencies: Vec<Dependency>) -> DependencyGraph {
    dependencies.sort();
    dependencies.dedup();
    DependencyGraph { dependencies }
}
