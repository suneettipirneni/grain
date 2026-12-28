use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, bail, ensure};

use super::{Config, OutputMode, Outputs, load, run_project};
use crate::options::ProjectArgs;

#[derive(serde::Serialize)]
struct Project {
    path: PathBuf,
    #[serde(skip)]
    config: Config,
    #[serde(rename = "config")]
    resolved: serde_json::Value,
}

pub(crate) fn run(mut args: ProjectArgs) -> Result<()> {
    let cwd = std::env::current_dir()?.canonicalize()?;
    if args.config.is_empty() {
        args.config.push(load::discover(&cwd)?);
    }
    let mut plan = Plan {
        show_config: args.show_config,
        ..Plan::default()
    };
    for path in args.config {
        plan.add(&path)?;
    }
    let projects = plan.select(&args.filter, &cwd)?;
    ensure!(
        !args.print_model || projects.len() == 1,
        "--print-model requires one project. Use --filter or --config to select one"
    );
    validate(&projects)?;
    if args.show_config {
        return crate::files::write_json(None, &projects);
    }
    let mode = if args.print_model {
        OutputMode::PrintModel
    } else if args.update {
        OutputMode::UpdateBaselines
    } else {
        OutputMode::Write
    };
    let multiple = projects.len() > 1;
    for project in projects {
        let label = project
            .path
            .strip_prefix(&cwd)
            .unwrap_or(&project.path)
            .display();
        if args.list {
            println!("{label}");
            continue;
        }
        if multiple {
            eprintln!("Running {label}");
        }
        run_project(&project.path, project.config, mode).with_context(|| format!("run {label}"))?;
    }
    Ok(())
}

#[derive(Default)]
struct Plan {
    show_config: bool,
    active: BTreeSet<PathBuf>,
    seen: BTreeSet<PathBuf>,
    projects: Vec<Project>,
}

impl Plan {
    fn add(&mut self, path: &Path) -> Result<()> {
        let path = path
            .canonicalize()
            .with_context(|| format!("locate config {}", path.display()))?;
        ensure!(
            !self.active.contains(&path),
            "project cycle at {}",
            path.display()
        );
        if !self.seen.insert(path.clone()) {
            return Ok(());
        }
        let resolved = load::resolved(&path)?;
        let mut config: Config = load::validate(&path, &resolved)?;
        if let Some(entries) = config.projects.take() {
            ensure!(
                !entries.is_empty(),
                "empty projects list in {}",
                path.display()
            );
            self.active.insert(path.clone());
            let base = path.parent().context("project needs a parent directory")?;
            for entry in entries {
                for child in expand(base, &entry)? {
                    self.add(&child)?;
                }
            }
            self.active.remove(&path);
        } else {
            self.projects.push(Project {
                path,
                config,
                resolved: if self.show_config {
                    resolved
                } else {
                    serde_json::Value::Null
                },
            });
        }
        Ok(())
    }

    fn select(self, filters: &[PathBuf], cwd: &Path) -> Result<Vec<Project>> {
        if filters.is_empty() {
            return Ok(self.projects);
        }
        let mut selected = BTreeSet::new();
        for filter in filters {
            ensure!(!filter.as_os_str().is_empty(), "empty project filter");
            let path = cwd.join(filter).canonicalize().ok();
            let matches = self
                .projects
                .iter()
                .filter(|project| project.matches(filter, path.as_deref()))
                .collect::<Vec<_>>();
            match matches.as_slice() {
                [] => bail!(
                    "no project matches {}. Use --list to see available configs",
                    filter.display()
                ),
                [project] => {
                    selected.insert(project.path.clone());
                }
                _ => bail!(
                    "ambiguous project {}. Use a config path from --list",
                    filter.display()
                ),
            }
        }
        Ok(self
            .projects
            .into_iter()
            .filter(|project| selected.contains(&project.path))
            .collect())
    }
}

// Expand one directory level per wildcard, skipping symlinks and generated directories.
fn expand(base: &Path, entry: &Path) -> Result<Vec<PathBuf>> {
    ensure!(
        !entry.as_os_str().is_empty(),
        "empty project path in {}",
        base.display()
    );
    let mut paths = vec![base.to_owned()];
    let mut wildcard = false;
    for part in entry.components() {
        let part = part.as_os_str();
        if part == "*" {
            wildcard = true;
            let mut children = Vec::new();
            for parent in paths {
                if !parent.try_exists()? {
                    continue;
                }
                for item in
                    fs::read_dir(&parent).with_context(|| format!("list {}", parent.display()))?
                {
                    let item = item?;
                    let name = item.file_name();
                    let name = name.to_string_lossy();
                    if item.file_type()?.is_dir()
                        && !name.starts_with('.')
                        && !matches!(&*name, "node_modules" | "target" | "dist")
                    {
                        children.push(item.path());
                    }
                }
            }
            paths = children;
        } else {
            ensure!(
                !part.to_string_lossy().contains('*'),
                "use * as a whole directory segment in {}",
                entry.display()
            );
            for path in &mut paths {
                path.push(part);
            }
        }
    }
    for path in &mut paths {
        if path.is_dir() {
            *path = load::project_file(path)?.unwrap_or_else(|| path.join("graindoc.json"));
        }
    }
    if wildcard {
        paths.retain(|path| path.is_file() || path.is_symlink());
        paths.sort();
        ensure!(
            !paths.is_empty(),
            "no configs match {} in {}",
            entry.display(),
            base.display()
        );
    }
    Ok(paths)
}

// Normalize new paths too, so two projects can't claim the same output
// through a symlink or a parent directory that hasn't been created yet.
fn output_path(path: &Path) -> Result<PathBuf> {
    let mut output = PathBuf::new();
    for part in std::path::absolute(path)?.components() {
        if part == std::path::Component::ParentDir {
            output.pop();
        } else {
            output.push(part);
        }
    }
    for parent in output.ancestors() {
        if parent.try_exists()? {
            return Ok(parent.canonicalize()?.join(output.strip_prefix(parent)?));
        }
    }
    bail!("output has no existing parent: {}", path.display())
}

fn validate(projects: &[Project]) -> Result<()> {
    let mut outputs = BTreeMap::new();
    for project in projects {
        project
            .validate()
            .with_context(|| format!("validate {}", project.path.display()))?;
        for path in project.config.outputs.paths() {
            let path = output_path(path)?;
            if let Some(other) = outputs.insert(path.clone(), &project.path) {
                bail!(
                    "output conflict at {} between {} and {}",
                    path.display(),
                    other.display(),
                    project.path.display()
                );
            }
        }
    }
    // Directory outputs (Markdown and YAML) own generated files below them.
    for (path, project) in &outputs {
        for ancestor in path.ancestors().skip(1) {
            if let Some(other) = outputs.get(ancestor)
                && other != project
            {
                bail!(
                    "output conflict: {} from {} is inside {} from {}",
                    path.display(),
                    project.display(),
                    ancestor.display(),
                    other.display()
                );
            }
        }
    }
    Ok(())
}

impl Project {
    fn matches(&self, filter: &Path, path: Option<&Path>) -> bool {
        let dir = self.path.parent();
        let name = if self.path.ends_with("grain.json") || self.path.ends_with("graindoc.json") {
            dir.and_then(Path::file_name)
        } else {
            self.path.file_stem()
        };
        name == Some(filter.as_os_str()) || path.is_some_and(|p| p == self.path || Some(p) == dir)
    }

    fn validate(&self) -> Result<()> {
        let config = &self.config;
        ensure!(
            config.input.is_none() || config.inputs.is_empty(),
            "configure input or inputs, not both"
        );
        if config.input.is_none() && config.inputs.is_empty() && config.models.is_empty() {
            bail!("configure input, a nonempty inputs array, or existing models");
        }
        Ok(())
    }
}

impl Outputs {
    fn paths(&self) -> impl Iterator<Item = &PathBuf> {
        self.model
            .iter()
            .map(|o| &o.path)
            .chain(&self.types)
            .chain(&self.graph)
            .chain(self.markdown.iter().chain(&self.yaml).map(|o| &o.path))
            .chain(
                self.reports
                    .iter()
                    .flat_map(|o| std::iter::once(&o.path).chain(&o.baseline)),
            )
            .chain(self.rollups.iter().map(|o| &o.path))
            .chain(&self.metadata)
            .chain(&self.tsdoc_metadata)
    }
}
