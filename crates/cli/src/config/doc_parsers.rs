use std::path::PathBuf;

use anyhow::{Context, Result, bail, ensure};
use grain_model::{ApiModel, DependencyGraph};
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct DocParser {
    module: Option<String>,
    command: Option<PathBuf>,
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
    let mut packages: Vec<_> = model.packages.iter().map(|pkg| pkg.id.clone()).collect();
    packages.sort();
    for parser in parsers {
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
