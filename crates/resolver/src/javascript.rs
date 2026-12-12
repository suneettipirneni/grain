use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use anyhow::{Context, Result, ensure};
use grain_core::ResolverProject;
use grain_model::{Dependency, DependencyGraph, Ecosystem, PackageId};
use serde_json::Value;

use crate::{graph, read_json};

pub fn npm(project: &ResolverProject) -> Result<DependencyGraph> {
    if project.locked {
        ensure!(
            project
                .root
                .ancestors()
                .any(|root| root.join("package-lock.json").is_file()
                    || root.join("npm-shrinkwrap.json").is_file()),
            "npm lockfile not found"
        );
    }
    let mut command = Command::new("npm");
    command.current_dir(&project.root).args([
        "ls",
        "--all",
        "--long",
        "--json",
        "--package-lock-only",
    ]);
    if project.offline {
        command.arg("--offline");
    }
    let tree = read_json(&mut command)?;
    let mut dependencies = Vec::new();
    npm_tree(&tree, None, &mut dependencies);
    Ok(graph(dependencies))
}

fn npm_tree(
    node: &Value,
    alias: Option<&str>,
    dependencies: &mut Vec<Dependency>,
) -> Option<PackageId> {
    let own = node["name"]
        .as_str()
        .or(alias)
        .zip(node["version"].as_str())
        .map(|(name, version)| PackageId::new(Ecosystem::Npm, name, version));
    if let Some(children) = node["dependencies"].as_object() {
        for (alias, child) in children {
            if let Some(to) = npm_tree(child, Some(alias), dependencies)
                && let Some(from) = &own
            {
                dependencies.push(Dependency {
                    from: from.clone(),
                    alias: alias.clone(),
                    to,
                    condition: None,
                });
            }
        }
    }
    own
}

pub fn pnpm(project: &ResolverProject) -> Result<DependencyGraph> {
    Ok(pnpm_graph(&pnpm_list(project)?))
}

pub(super) fn pnpm_workspace(project: &ResolverProject) -> Result<(Vec<PathBuf>, DependencyGraph)> {
    let trees = pnpm_list(project)?;
    Ok((manifests(&trees, "path")?, pnpm_graph(&trees)))
}

pub(super) fn npm_workspace(project: &ResolverProject) -> Result<(Vec<PathBuf>, DependencyGraph)> {
    let graph = npm(project)?;
    let mut command = Command::new("npm");
    command.current_dir(&project.root).args([
        "query",
        ".workspace",
        "--package-lock-only",
        "--json",
    ]);
    if project.offline {
        command.arg("--offline");
    }
    let members = read_json(&mut command)?;
    Ok((
        manifests(
            members
                .as_array()
                .context("expected npm workspace package array")?,
            "realpath",
        )?,
        graph,
    ))
}

fn manifests(trees: &[Value], field: &str) -> Result<Vec<PathBuf>> {
    trees
        .iter()
        .map(|member| {
            let path = member[field]
                .as_str()
                .context("workspace package records are missing their location")?;
            Ok(Path::new(path).join("package.json"))
        })
        .collect()
}

fn pnpm_list(project: &ResolverProject) -> Result<Vec<Value>> {
    if project.locked {
        ensure!(
            project
                .root
                .ancestors()
                .any(|root| root.join("pnpm-lock.yaml").is_file()),
            "pnpm lockfile not found"
        );
    }
    let mut command = Command::new("pnpm");
    command.current_dir(&project.root).args([
        "list",
        "-r",
        "--depth",
        "Infinity",
        "--long",
        "--json",
        "--lockfile-only",
    ]);
    if project.offline {
        command.env("npm_config_offline", "true");
    }
    serde_json::from_value(read_json(&mut command)?)
        .context("expected pnpm workspace package array")
}

fn pnpm_graph(trees: &[Value]) -> DependencyGraph {
    let projects: BTreeMap<_, _> = trees
        .iter()
        .filter_map(|node| {
            Some((
                node["path"].as_str()?,
                PackageId::new(
                    Ecosystem::Npm,
                    node["name"].as_str()?,
                    node["version"].as_str()?,
                ),
            ))
        })
        .collect();
    let mut dependencies = Vec::new();
    for node in trees {
        pnpm_tree(node, None, &projects, &mut dependencies);
    }
    graph(dependencies)
}

fn pnpm_tree(
    node: &Value,
    alias: Option<&str>,
    projects: &BTreeMap<&str, PackageId>,
    dependencies: &mut Vec<Dependency>,
) -> Option<PackageId> {
    let own = pnpm_identity(node, alias, projects);
    for key in [
        "dependencies",
        "devDependencies",
        "optionalDependencies",
        "unsavedDependencies",
    ] {
        if let Some(children) = node[key].as_object() {
            for (alias, child) in children {
                if let Some(to) = pnpm_tree(child, Some(alias), projects, dependencies)
                    && let Some(from) = &own
                {
                    dependencies.push(Dependency {
                        from: from.clone(),
                        alias: alias.clone(),
                        to,
                        condition: None,
                    });
                }
            }
        }
    }
    own
}

fn pnpm_identity(
    node: &Value,
    alias: Option<&str>,
    projects: &BTreeMap<&str, PackageId>,
) -> Option<PackageId> {
    let version = node["version"].as_str()?;
    if version.starts_with("link:") || version.starts_with("file:") {
        if let Some(path) = node["path"].as_str() {
            if let Some(project) = projects.get(path) {
                return Some(project.clone());
            }
            let manifest = fs::read(Path::new(path).join("package.json")).ok()?;
            let manifest: Value = serde_json::from_slice(&manifest).ok()?;
            return Some(PackageId::new(
                Ecosystem::Npm,
                manifest["name"].as_str()?,
                manifest["version"].as_str()?,
            ));
        }
        return None;
    }
    let name = node["name"].as_str().or(node["from"].as_str()).or(alias)?;
    Some(PackageId::new(Ecosystem::Npm, name, version))
}
