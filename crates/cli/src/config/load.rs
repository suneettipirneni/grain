use std::{
    collections::BTreeSet,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, bail, ensure};
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::files::read;

pub(crate) fn project_file(directory: &Path) -> Result<Option<PathBuf>> {
    for name in ["graindoc.json", "grain.json"] {
        let path = directory.join(name);
        match path.symlink_metadata() {
            Ok(_) => {
                ensure!(path.is_file(), "expected a file at {}", path.display());
                return Ok(Some(path));
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error).with_context(|| format!("inspect {}", path.display())),
        }
    }
    Ok(None)
}

pub(super) fn discover(start: &Path) -> Result<PathBuf> {
    for directory in start.ancestors() {
        if let Some(path) = project_file(directory)? {
            return Ok(path);
        }
        if directory.join(".git").try_exists()? {
            break;
        }
    }
    bail!(
        "no graindoc.json or grain.json found searching upward from {}. Run graindoc init or pass --config <FILE>",
        start.display()
    )
}

pub(super) fn read_config<T: DeserializeOwned>(path: &Path) -> Result<T> {
    let input = resolved(path)?;
    validate(path, &input)
}

pub(super) fn resolved(path: &Path) -> Result<Value> {
    load(path, &mut BTreeSet::new(), None)
}

pub(super) fn validate<T: DeserializeOwned>(path: &Path, input: &Value) -> Result<T> {
    serde_path_to_error::deserialize(input).with_context(|| format!("validate {}", path.display()))
}

fn load(path: &Path, active: &mut BTreeSet<PathBuf>, project: Option<&Path>) -> Result<Value> {
    let path = path
        .canonicalize()
        .with_context(|| format!("locate config {}", path.display()))?;
    ensure!(
        active.insert(path.clone()),
        "configuration inheritance cycle at {}",
        path.display()
    );
    let mut input: Value = read(&path)?;
    let directory = path
        .parent()
        .context("configuration has no parent directory")?;
    let object = input
        .as_object_mut()
        .context("configuration must be a JSON object")?;
    let extends = object.remove("extends");
    // Inheriting workspace settings must never schedule sibling projects.
    if project.is_some() {
        object.remove("projects");
    }
    let project = project.unwrap_or(directory);
    resolve_paths(
        &mut input,
        Base {
            file: directory,
            project,
        },
    );
    let mut inherited = if let Some(extends) = extends {
        let parent = extends
            .as_str()
            .context("extends must be a relative or absolute configuration path")?;
        load(&directory.join(parent), active, Some(project))?
    } else {
        Value::Object(Default::default())
    };
    merge(&mut inherited, input);
    active.remove(&path);
    Ok(inherited)
}

#[derive(Clone, Copy)]
struct Base<'a> {
    file: &'a Path,
    project: &'a Path,
}

fn resolve_paths(input: &mut Value, base: Base<'_>) {
    if let Some(site) = input.get_mut("site") {
        for key in ["content", "output"] {
            if let Some(path) = site.get_mut(key) {
                resolve(path, base);
            }
        }
    }
    if let Some(object) = input.get_mut("input") {
        resolve_input(object, base);
    }
    if let Some(inputs) = input.get_mut("inputs").and_then(Value::as_array_mut) {
        for object in inputs {
            resolve_input(object, base);
        }
    }
    if let Some(parsers) = input.get_mut("doc_parsers").and_then(Value::as_array_mut) {
        for parser in parsers {
            resolve_doc_parser(parser, base);
        }
    }
    for key in ["graphs", "models"] {
        if let Some(paths) = input.get_mut(key).and_then(Value::as_array_mut) {
            for path in paths {
                resolve(path, base);
            }
        }
    }
    if let Some(outputs) = input.get_mut("outputs") {
        for key in ["metadata", "tsdoc_metadata", "graph", "types"] {
            if let Some(path) = outputs.get_mut(key) {
                resolve(path, base);
            }
        }
        for key in ["model", "fragments", "markdown", "yaml"] {
            if let Some(path) = outputs
                .get_mut(key)
                .and_then(|output| output.get_mut("path"))
            {
                resolve(path, base);
            }
        }
        for key in ["reports", "rollups"] {
            if let Some(items) = outputs.get_mut(key).and_then(Value::as_array_mut) {
                for item in items {
                    for key in ["path", "baseline"] {
                        if let Some(path) = item.get_mut(key) {
                            resolve(path, base);
                        }
                    }
                }
            }
        }
    }
}

fn resolve_input(input: &mut Value, base: Base<'_>) {
    for key in [
        "manifest",
        "entry",
        "tsconfig",
        "typescript",
        "root",
        "source",
    ] {
        if let Some(path) = input.get_mut(key) {
            resolve(path, base);
        }
    }
    if let Some(entries) = input.get_mut("entry_points").and_then(Value::as_array_mut) {
        for entry in entries {
            if let Some(file) = entry.get_mut("file") {
                resolve(file, base);
            }
        }
    }
    resolve_command(input, base);
}

fn resolve_doc_parser(parser: &mut Value, base: Base<'_>) {
    if let Some(module) = parser.get_mut("module")
        && module.as_str().is_some_and(|name| {
            name.starts_with("${projectDir}/")
                || name.starts_with("./")
                || name.starts_with("../")
                || name.starts_with(".\\")
                || name.starts_with("..\\")
        })
    {
        resolve(module, base);
    }
    if let Some(parser) = parser.as_object_mut() {
        resolve(parser.entry("root").or_insert_with(|| ".".into()), base);
    }
    resolve_command(parser, base);
}

fn resolve_command(input: &mut Value, base: Base<'_>) {
    if let Some(command) = input.get_mut("command")
        && command.as_str().is_some_and(|word| {
            word.starts_with("${projectDir}/") || grain_extension::is_program_path(Path::new(word))
        })
    {
        resolve(command, base);
    }
}

fn resolve(node: &mut Value, base: Base<'_>) {
    if let Some(path) = node.as_str() {
        let resolved = match Path::new(path).strip_prefix("${projectDir}") {
            Ok(relative) => base.project.join(relative),
            Err(_) => base.file.join(path),
        };
        *node = resolved.to_string_lossy().into_owned().into();
    }
}

fn merge(base: &mut Value, value: Value) {
    match (base, value) {
        (Value::Object(base), Value::Object(child)) => {
            for (key, value) in child {
                merge(base.entry(key).or_insert(Value::Null), value);
            }
        }
        (base, value) => *base = value,
    }
}
