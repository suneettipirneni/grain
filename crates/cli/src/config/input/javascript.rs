use std::{
    collections::BTreeSet,
    path::{Path, PathBuf},
    thread,
};

use anyhow::{Result, bail, ensure};
use grain_core::ResolverProject;
use grain_extractor_typescript::{TypeScriptManifest, TypeScriptOptions};
use grain_resolver::{JavascriptWorkspace, WorkspaceManager};
use serde::Deserialize;

use super::{Batch, extract_typescript};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(in crate::config) struct Workspace {
    root: Option<PathBuf>,
    manager: Option<WorkspaceManager>,
    typescript: Option<PathBuf>,
    #[serde(default)]
    packages: BTreeSet<String>,
    #[serde(default)]
    exclude: BTreeSet<String>,
    #[serde(default)]
    include_private: bool,
    #[serde(default)]
    skip_missing: bool,
    #[serde(default)]
    offline: bool,
}

impl Workspace {
    pub(super) fn extract(self, config_root: &Path, batch: &mut Batch) -> Result<()> {
        let workspace_root = self.root.as_deref().unwrap_or(config_root);
        let workspace = JavascriptWorkspace::resolve(
            &ResolverProject {
                root: workspace_root.to_owned(),
                locked: true,
                offline: self.offline,
            },
            self.manager,
        )?;
        let jobs = self.jobs(workspace.manifests)?;
        let workers = thread::available_parallelism().map_or(1, |count| count.get().min(4));
        for chunk in jobs.chunks(workers) {
            let results = thread::scope(|scope| {
                let tasks: Vec<_> = chunk
                    .iter()
                    .map(|options| scope.spawn(|| extract_typescript(options)))
                    .collect();
                tasks
                    .into_iter()
                    .map(|task| task.join().expect("TypeScript extraction worker"))
                    .collect::<Result<Vec<_>>>()
            })?;
            for (extracted, options) in results.into_iter().zip(chunk) {
                batch.push(extracted, Some(options.clone()));
            }
        }
        batch
            .graph
            .dependencies
            .extend(workspace.graph.dependencies);
        Ok(())
    }

    fn jobs(&self, manifests: Vec<PathBuf>) -> Result<Vec<TypeScriptOptions>> {
        let mut requested = self.packages.clone();
        let mut jobs = Vec::new();
        for manifest in manifests {
            let package = TypeScriptManifest::read(&manifest)?;
            let named = self.packages.contains(&package.name);
            if self.exclude.contains(&package.name)
                || (!named
                    && (!self.packages.is_empty() || (package.private && !self.include_private)))
            {
                continue;
            }
            requested.remove(&package.name);
            let entry = package.declaration_entry(&manifest);
            if let Some(entry) = &entry
                && !entry.is_file()
            {
                self.missing(
                    &package.name,
                    &format!("declaration file {} is missing", entry.display()),
                )?;
                continue;
            }
            let mut entry_points = Vec::new();
            for point in package.named_entries(&manifest)? {
                if point.file.is_file() {
                    entry_points.push(point);
                } else {
                    self.missing(
                        &package.name,
                        &format!(
                            "declaration file {} for {} is missing",
                            point.file.display(),
                            point.route.label()
                        ),
                    )?;
                }
            }
            if entry.is_none() && entry_points.is_empty() {
                if named {
                    self.missing(&package.name, "no declaration entry points")?;
                }
                continue;
            }
            jobs.push(TypeScriptOptions {
                manifest,
                entry,
                tsconfig: None,
                typescript: self.typescript.clone(),
                bundle: Vec::new(),
                entry_points,
            });
        }
        ensure!(
            requested.is_empty(),
            "workspace packages were not selected: {}",
            requested.into_iter().collect::<Vec<_>>().join(", ")
        );
        ensure!(
            !jobs.is_empty(),
            "no workspace packages with built TypeScript declarations were selected"
        );
        Ok(jobs)
    }

    fn missing(&self, package: &str, reason: &str) -> Result<()> {
        if self.skip_missing {
            eprintln!("Skipping {package}: {reason}");
            Ok(())
        } else {
            bail!("cannot extract {package}: {reason}")
        }
    }
}
