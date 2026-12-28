use std::path::PathBuf;

use anyhow::{Context, Result, bail, ensure};
use grain_model::{ApiModel, DependencyGraph};
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ParserConfig {
    #[cfg(feature = "tsrs")]
    builtin: Option<String>,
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

// Normalize the JSON forms before any extraction or subprocess starts.
#[derive(Deserialize)]
#[serde(try_from = "ParserConfig")]
pub(super) enum DocParser {
    #[cfg(feature = "tsrs")]
    JsDoc {
        source: PathBuf,
        package: String,
    },
    Model(Program),
    Edits(Program),
}

pub(super) struct Program {
    command: PathBuf,
    args: Vec<String>,
    label: String,
    root: PathBuf,
    options: Value,
}

impl TryFrom<ParserConfig> for DocParser {
    type Error = anyhow::Error;

    fn try_from(parser: ParserConfig) -> Result<Self> {
        ensure!(
            !parser.documentation_only || parser.command.is_some(),
            "documentation_only requires a parser command"
        );
        #[cfg(feature = "tsrs")]
        if let Some(name) = parser.builtin {
            ensure!(
                name == "jsdoc"
                    && parser.command.is_none()
                    && parser.module.is_none()
                    && parser.args.is_empty(),
                "expected standalone jsdoc parser"
            );
            let source = parser.options["source"]
                .as_str()
                .context("JSDoc requires a source directory")?;
            let package = parser.options["package"]
                .as_str()
                .context("JSDoc requires a package coordinate")?;
            return Ok(Self::JsDoc {
                source: parser.root.join(source),
                package: package.into(),
            });
        }
        let (command, args, label) = match (parser.module, parser.command) {
            (Some(module), None) if !module.is_empty() && parser.args.is_empty() => {
                let args = vec![
                    "--input-type=module".into(),
                    "-e".into(),
                    include_str!("doc_parser.mjs").into(),
                    "--".into(),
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
        let program = Program {
            command,
            args,
            label,
            root: parser.root,
            options: parser.options,
        };
        Ok(if parser.documentation_only {
            Self::Edits(program)
        } else {
            Self::Model(program)
        })
    }
}

fn identities(model: &ApiModel) -> Vec<grain_model::PackageId> {
    let mut ids: Vec<_> = model.packages.iter().map(|pkg| pkg.id.clone()).collect();
    ids.sort();
    ids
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
    // Parsers run in order. A command may change files read by a later parser.
    for parser in parsers {
        match parser {
            #[cfg(feature = "tsrs")]
            DocParser::JsDoc { source, package } => {
                grain_extractor_typescript::jsdoc::SourceDocs::read(&source)?
                    .apply(&mut model, &package)?;
            }
            DocParser::Edits(p) => {
                model = grain_extension::parse_doc_edits(
                    &p.command, &p.args, &p.root, p.options, model,
                )
                .with_context(|| format!("run documentation parser {}", p.label))?;
            }
            DocParser::Model(p) => {
                let packages = identities(&model);
                let response =
                    grain_extension::parse_docs(&p.command, &p.args, &p.root, p.options, model)
                        .with_context(|| format!("run documentation parser {}", p.label))?;
                ensure!(
                    identities(&response.model) == packages,
                    "documentation parser {} must preserve the input package identities",
                    p.label
                );
                graph.dependencies.extend(response.graph.dependencies);
                model = response.model;
            }
        }
    }
    Ok(model)
}
