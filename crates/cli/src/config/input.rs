mod javascript;

use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use grain_core::{Extraction, Extractor, model};
use grain_extractor_python::{PythonExtractor, PythonOptions};
use grain_extractor_rust::{RustExtractor, RustOptions};
use grain_extractor_typescript::{TypeScriptEntry, TypeScriptExtractor, TypeScriptOptions};
use grain_model::{ApiModel, DependencyGraph, PackageId};
use grain_resolver::CargoOptions;
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(tag = "language", rename_all = "kebab-case", deny_unknown_fields)]
pub(super) enum Input {
    Python {
        source: PathBuf,
        name: String,
        version: String,
    },
    Rust {
        manifest: PathBuf,
        package: Option<String>,
        toolchain: Option<String>,
        #[serde(default)]
        features: Vec<String>,
        #[serde(default)]
        offline: bool,
        #[serde(default)]
        fresh: bool,
    },
    Typescript {
        manifest: PathBuf,
        entry: Option<PathBuf>,
        tsconfig: Option<PathBuf>,
        typescript: Option<PathBuf>,
        #[serde(default)]
        bundle: Vec<String>,
        #[serde(default)]
        entry_points: Vec<TypeScriptEntry>,
    },
    TypescriptWorkspace(javascript::Workspace),
    Extension {
        command: PathBuf,
        #[serde(default)]
        args: Vec<String>,
        root: Option<PathBuf>,
        #[serde(default = "default_extension_options")]
        options: Value,
    },
}

fn default_extension_options() -> Value {
    Value::Object(Default::default())
}

pub(super) struct Batch {
    pub model: ApiModel,
    pub graph: DependencyGraph,
    pub typescript: Vec<(PackageId, TypeScriptOptions)>,
    pub cache_inputs: grain_core::ExtractionInputs,
}

impl Batch {
    pub(super) fn extract(inputs: Vec<Input>, config_path: &Path) -> Result<Self> {
        let config_file = config_path.canonicalize()?;
        let root = config_file
            .parent()
            .context("configuration has no parent directory")?;
        let mut batch = Self {
            model: model(Vec::new()),
            graph: DependencyGraph::default(),
            typescript: Vec::new(),
            cache_inputs: Default::default(),
        };
        for input in inputs {
            batch.add(input, root)?;
        }
        Ok(batch)
    }

    fn add(&mut self, input: Input, config_root: &Path) -> Result<()> {
        match input {
            Input::Python {
                source,
                name,
                version,
            } => {
                let extraction = PythonExtractor.extract(&PythonOptions {
                    source,
                    name,
                    version,
                    sha256: None,
                })?;
                self.push(extraction, None);
            }
            Input::Rust {
                manifest,
                package,
                toolchain,
                features,
                offline,
                fresh,
            } => {
                let extracted = RustExtractor.extract(&RustOptions {
                    cargo: CargoOptions {
                        manifest,
                        toolchain: toolchain
                            .or_else(|| Some(crate::options::RUSTDOC_TOOLCHAIN.to_owned())),
                        features,
                        locked: true,
                        offline,
                        ..CargoOptions::default()
                    },
                    package,
                    fresh,
                })?;
                self.push(extracted, None);
            }
            Input::Typescript {
                manifest,
                entry,
                tsconfig,
                typescript,
                bundle,
                entry_points,
            } => {
                let options = TypeScriptOptions {
                    manifest,
                    entry,
                    tsconfig,
                    typescript,
                    bundle,
                    entry_points,
                };
                self.push(extract_typescript(&options)?, Some(options));
            }
            Input::TypescriptWorkspace(workspace) => workspace.extract(config_root, self)?,
            Input::Extension {
                command,
                args,
                root,
                options,
            } => {
                self.cache_inputs.uncacheable =
                    Some("protocol-1 external extractor has undeclared inputs".into());
                let response = grain_extension::extract(
                    &command,
                    &args,
                    root.as_deref().unwrap_or(config_root),
                    options,
                )?;
                self.model.packages.extend(response.model.packages);
                self.graph.dependencies.extend(response.graph.dependencies);
            }
        }
        Ok(())
    }

    fn push(&mut self, extraction: Extraction, typescript: Option<TypeScriptOptions>) {
        if let Some(options) = typescript {
            self.typescript
                .push((extraction.package.id.clone(), options));
        }
        self.cache_inputs.paths.extend(extraction.inputs.paths);
        if extraction.inputs.uncacheable.is_some() {
            self.cache_inputs.uncacheable = extraction.inputs.uncacheable;
        }
        self.model.packages.push(extraction.package);
        self.graph
            .dependencies
            .extend(extraction.dependencies.dependencies);
    }
}

fn extract_typescript(options: &TypeScriptOptions) -> Result<Extraction> {
    TypeScriptExtractor
        .extract(options)
        .with_context(|| format!("extract TypeScript package {}", options.manifest.display()))
}
