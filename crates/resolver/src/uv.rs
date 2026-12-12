use std::{collections::BTreeMap, process::Command};

use anyhow::{Context, Result};
use grain_core::ResolverProject;
use grain_model::{Dependency, DependencyGraph, Ecosystem, PackageId};

use crate::{graph, read_json};

pub fn resolve(project: &ResolverProject) -> Result<DependencyGraph> {
    let mut command = Command::new("uv");
    command
        .current_dir(&project.root)
        .args(["workspace", "metadata", "--frozen", "--no-cache"]);
    if project.offline {
        command.arg("--offline");
    }
    let result = read_json(&mut command)?;
    let resolution = result["resolution"]
        .as_object()
        .context("uv metadata has no resolution graph")?;
    let packages: BTreeMap<_, _> = resolution
        .iter()
        .filter_map(|(id, value)| {
            Some((
                id.as_str(),
                PackageId::new(
                    Ecosystem::Pypi,
                    value["name"].as_str()?,
                    value["version"].as_str()?,
                ),
            ))
        })
        .collect();
    let mut dependencies = Vec::new();
    for (key, node) in resolution {
        let Some(from) = packages.get(key.as_str()) else {
            continue;
        };
        for edge in node["dependencies"].as_array().into_iter().flatten() {
            let Some(to) = edge["id"].as_str().and_then(|id| packages.get(id)) else {
                continue;
            };
            dependencies.push(Dependency {
                from: from.clone(),
                alias: to.name.clone(),
                to: to.clone(),
                condition: edge["marker"].as_str().map(str::to_owned),
            });
        }
    }
    Ok(graph(dependencies))
}
