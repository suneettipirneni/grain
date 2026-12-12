use std::{collections::BTreeMap, path::PathBuf, process::Command};

use anyhow::{Context, Result, bail};
use grain_model::{Dependency, DependencyGraph, Ecosystem, PackageId};
use serde::Deserialize;

use crate::{command_output, graph};

#[derive(Debug, Clone, Default)]
pub struct CargoOptions {
    pub manifest: PathBuf,
    pub toolchain: Option<String>,
    pub locked: bool,
    pub offline: bool,
    pub features: Vec<String>,
    pub all_features: bool,
    pub no_default_features: bool,
    pub target: Option<String>,
}

impl CargoOptions {
    pub fn command(&self, subcommand: &str) -> Command {
        let mut command = Command::new("cargo");
        if let Some(toolchain) = &self.toolchain {
            command.arg(format!("+{toolchain}"));
        }
        command
            .arg(subcommand)
            .arg("--manifest-path")
            .arg(&self.manifest);
        if self.locked {
            command.arg("--locked");
        }
        if self.offline {
            command.arg("--offline");
        }
        if !self.features.is_empty() {
            command.arg("--features").arg(self.features.join(","));
        }
        if self.all_features {
            command.arg("--all-features");
        }
        if self.no_default_features {
            command.arg("--no-default-features");
        }
        command
    }
}

pub struct CargoResolver;

impl CargoResolver {
    pub fn query(options: &CargoOptions) -> Result<CargoMetadata> {
        let mut command = options.command("metadata");
        command.args(["--format-version", "1"]);
        if let Some(target) = &options.target {
            command.args(["--filter-platform", target]);
        }
        serde_json::from_slice(&command_output(&mut command)?).context("decode Cargo metadata")
    }
}

#[derive(Deserialize)]
pub struct CargoMetadata {
    pub packages: Vec<CargoPackage>,
    pub target_directory: PathBuf,
    workspace_default_members: Vec<String>,
    resolve: Option<Resolution>,
}

#[derive(Deserialize)]
pub struct CargoPackage {
    pub id: String,
    pub name: String,
    pub version: String,
    pub manifest_path: PathBuf,
    pub targets: Vec<CargoTarget>,
}

impl CargoPackage {
    pub fn coordinate(&self) -> PackageId {
        PackageId::new(Ecosystem::Cargo, &self.name, &self.version)
    }
}

#[derive(Deserialize)]
pub struct CargoTarget {
    pub name: String,
    pub kind: Vec<String>,
}

#[derive(Deserialize)]
struct Resolution {
    nodes: Vec<Node>,
    root: Option<String>,
}

#[derive(Deserialize)]
struct Node {
    id: String,
    deps: Vec<Edge>,
}

#[derive(Deserialize)]
struct Edge {
    name: String,
    pkg: String,
    dep_kinds: Vec<EdgeKind>,
}

#[derive(Deserialize)]
struct EdgeKind {
    kind: Option<String>,
    target: Option<String>,
}

impl CargoMetadata {
    pub fn select(&self, name: Option<&str>) -> Result<&CargoPackage> {
        let mut found: Vec<_> = self
            .packages
            .iter()
            .filter(|package| {
                name.map_or_else(
                    || {
                        self.resolve
                            .as_ref()
                            .and_then(|resolve| resolve.root.as_ref())
                            .map_or_else(
                                || self.workspace_default_members.contains(&package.id),
                                |id| &package.id == id,
                            )
                    },
                    |name| {
                        name == package.id
                            || name == package.name
                            || name == format!("{}@{}", package.name, package.version)
                    },
                )
            })
            .collect();
        match found.len() {
            0 => bail!(
                "no Cargo package matches {}",
                name.unwrap_or("the manifest")
            ),
            1 => Ok(found.remove(0)),
            _ => bail!(
                "multiple Cargo packages match {}; specify --package with a version",
                name.unwrap_or("the manifest")
            ),
        }
    }

    pub fn root_dependency(&self, alias: &str) -> Option<&CargoPackage> {
        let resolution = self.resolve.as_ref()?;
        let root = resolution.root.as_ref()?;
        let node = resolution.nodes.iter().find(|node| &node.id == root)?;
        let edge = node.deps.iter().find(|edge| edge.name == alias)?;
        self.packages.iter().find(|package| package.id == edge.pkg)
    }

    pub fn graph(&self) -> Result<DependencyGraph> {
        let packages: BTreeMap<_, _> = self
            .packages
            .iter()
            .map(|package| (&package.id, package.coordinate()))
            .collect();
        let mut dependencies = Vec::new();
        let resolution = self
            .resolve
            .as_ref()
            .context("Cargo did not return a resolution graph")?;
        for node in &resolution.nodes {
            let from = packages.get(&node.id).context("unknown Cargo graph node")?;
            for edge in &node.deps {
                let to = packages
                    .get(&edge.pkg)
                    .context("unknown Cargo dependency")?;
                for kind in &edge.dep_kinds {
                    if kind.kind.as_deref() == Some("build") {
                        continue;
                    }
                    dependencies.push(Dependency {
                        from: from.clone(),
                        alias: edge.name.clone(),
                        to: to.clone(),
                        condition: kind.target.clone(),
                    });
                }
            }
        }
        Ok(graph(dependencies))
    }
}
