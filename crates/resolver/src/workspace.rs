use std::{
    fs,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, bail, ensure};
use grain_core::ResolverProject;
use grain_model::DependencyGraph;
use serde::Deserialize;
use serde_json::Value;

use crate::javascript;

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WorkspaceManager {
    Npm,
    Pnpm,
}

pub struct JavascriptWorkspace {
    pub manifests: Vec<PathBuf>,
    pub graph: DependencyGraph,
}

impl JavascriptWorkspace {
    pub fn resolve(project: &ResolverProject, manager: Option<WorkspaceManager>) -> Result<Self> {
        let root = project
            .root
            .canonicalize()
            .with_context(|| format!("locate JavaScript workspace {}", project.root.display()))?;
        ensure!(root.is_dir(), "workspace root must be a directory");
        let (root, manager) = if let Some(manager) = manager {
            (root, manager)
        } else {
            detect(&root)?
        };
        let project = ResolverProject {
            root,
            ..project.clone()
        };
        let (mut manifests, graph) = match manager {
            WorkspaceManager::Npm => javascript::npm_workspace(&project),
            WorkspaceManager::Pnpm => javascript::pnpm_workspace(&project),
        }
        .with_context(|| format!("resolve {manager:?} workspace {}", project.root.display()))?;
        let root_manifest = project.root.join("package.json");
        if root_manifest.is_file() {
            manifests.push(root_manifest);
        }
        manifests.sort();
        manifests.dedup();
        Ok(Self { manifests, graph })
    }
}

fn detect(root: &Path) -> Result<(PathBuf, WorkspaceManager)> {
    for path in root.ancestors() {
        let manifest = path.join("package.json");
        let data: Value = if manifest.is_file() {
            serde_json::from_slice(&fs::read(&manifest)?)
                .with_context(|| format!("read {}", manifest.display()))?
        } else {
            Value::Null
        };
        let manager = data["packageManager"]
            .as_str()
            .map(|spec| spec.split('@').next().unwrap_or(spec));
        let npm =
            path.join("package-lock.json").is_file() || path.join("npm-shrinkwrap.json").is_file();
        let pnpm =
            path.join("pnpm-lock.yaml").is_file() || path.join("pnpm-workspace.yaml").is_file();
        let yarn = path.join("yarn.lock").is_file();
        let bun = path.join("bun.lock").is_file() || path.join("bun.lockb").is_file();
        let selected = match manager {
            Some(name) => name,
            None => match (npm, pnpm, yarn, bun) {
                (true, false, false, false) => "npm",
                (false, true, false, false) => "pnpm",
                (false, false, true, false) => "yarn",
                (false, false, false, true) => "bun",
                (false, false, false, false) if !data["workspaces"].is_null() => "npm",
                (false, false, false, false) => continue,
                _ => bail!(
                    "multiple JavaScript package manager files in {}; set packageManager or configure manager",
                    path.display()
                ),
            },
        };
        let manager = match selected {
            "npm" => WorkspaceManager::Npm,
            "pnpm" => WorkspaceManager::Pnpm,
            other => bail!(
                "JavaScript workspace resolver {other:?} is unsupported in {}",
                path.display()
            ),
        };
        return Ok((path.to_owned(), manager));
    }
    bail!(
        "could not detect a JavaScript package manager in {}",
        root.display()
    )
}
