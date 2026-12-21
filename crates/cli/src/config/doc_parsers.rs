use std::path::PathBuf;

use anyhow::{Context, Result, bail, ensure};
use grain_model::{ApiModel, DependencyGraph};
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct DocParser {
    #[cfg(feature = "tsrs")]
    builtin: Option<String>,
    #[cfg(feature = "tsrs")]
    #[serde(skip)]
    prepared: Option<grain_extractor_typescript::jsdoc::SourceDocs>,
    module: Option<String>,
    command: Option<PathBuf>,
    #[serde(default)]
    documentation_only: bool,
    root: PathBuf,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default = "default_options")]
    options: Value,
}

fn default_options() -> Value {
    Value::Object(Default::default())
}

pub(super) fn apply(
    parsers: Vec<DocParser>,
    mut model: ApiModel,
    graph: &mut DependencyGraph,
) -> Result<ApiModel> {
    if parsers.is_empty() {
        return Ok(model);
    }
    let _phase = grain_core::profile::phase("doc_parsers");
    let mut packages: Vec<_> = model.packages.iter().map(|pkg| pkg.id.clone()).collect();
    packages.sort();
    for parser in parsers {
        ensure!(
            !parser.documentation_only || parser.command.is_some(),
            "documentation_only requires a parser command"
        );
        #[cfg(feature = "tsrs")]
        if let Some(source) = parser.jsdoc_source()? {
            let coordinate = parser.options["package"]
                .as_str()
                .context("JSDoc requires a package coordinate")?;
            let docs = match parser.prepared {
                Some(docs) => docs,
                None => grain_extractor_typescript::jsdoc::SourceDocs::read(&source)?,
            };
            docs.apply(&mut model, coordinate)?;
            continue;
        }
        let (program, args, label) = match (parser.module, parser.command) {
            (Some(module), None) if !module.is_empty() && parser.args.is_empty() => {
                let args = vec![
                    "--input-type=module".to_owned(),
                    "-e".to_owned(),
                    include_str!("doc_parser.mjs").to_owned(),
                    "--".to_owned(),
                    module.clone(),
                ];
                (PathBuf::from("node"), args, module)
            }
            (None, Some(command)) => {
                let label = command.display().to_string();
                (command, parser.args, label)
            }
            _ => bail!(
                "each documentation parser needs either a module or a command with optional args"
            ),
        };
        if parser.documentation_only {
            model = grain_extension::parse_doc_edits(
                &program,
                &args,
                &parser.root,
                parser.options,
                model,
            )
            .with_context(|| format!("run documentation parser {label}"))?;
            continue;
        }
        let response =
            grain_extension::parse_docs(&program, &args, &parser.root, parser.options, model)
                .with_context(|| format!("run documentation parser {label}"))?;
        let mut parsed: Vec<_> = response
            .model
            .packages
            .iter()
            .map(|pkg| pkg.id.clone())
            .collect();
        parsed.sort();
        ensure!(
            packages == parsed,
            "documentation parser {label} must preserve the input package identities"
        );
        graph.dependencies.extend(response.graph.dependencies);
        model = response.model;
    }
    Ok(model)
}

#[cfg(feature = "tsrs")]
impl DocParser {
    fn jsdoc_source(&self) -> Result<Option<PathBuf>> {
        let Some(name) = &self.builtin else {
            return Ok(None);
        };
        ensure!(
            name == "jsdoc"
                && self.command.is_none()
                && self.module.is_none()
                && self.args.is_empty(),
            "expected standalone jsdoc parser"
        );
        Ok(Some(
            self.root.join(
                self.options["source"]
                    .as_str()
                    .context("JSDoc requires a source directory")?,
            ),
        ))
    }
}

// Only the first parser can be prepared before extraction. Later commands
// may depend on filesystem changes made by an earlier parser.
pub(super) fn extract(
    parsers: &mut [DocParser],
    inputs: Vec<super::Input>,
    path: &std::path::Path,
) -> Result<super::Batch> {
    #[cfg(feature = "tsrs")]
    if let Some(first) = parsers.first_mut()
        && let Some(source) = first.jsdoc_source()?
        && matches!(inputs.as_slice(), [super::Input::Typescript { .. }])
    {
        return std::thread::scope(|scope| {
            let worker = std::thread::Builder::new().spawn_scoped(scope, move || {
                grain_extractor_typescript::jsdoc::SourceDocs::read(&source)
            })?;
            let batch = super::Batch::extract(inputs, path);
            first.prepared = Some(
                worker
                    .join()
                    .map_err(|_| anyhow::anyhow!("source parser panicked"))??,
            );
            batch
        });
    }
    let _ = parsers;
    super::Batch::extract(inputs, path)
}
