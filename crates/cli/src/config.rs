mod doc_parsers;
mod input;
mod load;
pub(crate) use load::project_file;
mod projects;
mod site;
pub(super) use projects::run;
pub(super) use site::{site_api_cached, site_cached_watch_inputs, site_watch_inputs};

use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, bail};
use grain_core::{
    LinkOptions, MessageSettings, ReportOptions, SymbolLink, link, render_report, review_report,
};
use grain_extractor_typescript::{TypeScriptOptions, declaration_rollup};
use grain_model::{DependencyGraph, PackageId, Release, Severity};
use rayon::prelude::*;
use serde::Deserialize;

use input::{Batch, Input};

use crate::{
    files::{read, write, write_json},
    options::Scope,
    outputs::{metadata, read_model, render_documents},
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    // Editor metadata only. Never fetch or execute a schema from the project.
    #[serde(rename = "$schema")]
    _schema: Option<String>,
    projects: Option<Vec<PathBuf>>,
    site: Option<grain_site::Settings>,
    input: Option<Input>,
    #[serde(default)]
    inputs: Vec<Input>,
    #[serde(default)]
    graphs: Vec<PathBuf>,
    #[serde(default)]
    models: Vec<PathBuf>,
    #[serde(default)]
    doc_parsers: Vec<doc_parsers::DocParser>,
    #[serde(default)]
    scopes: Vec<String>,
    #[serde(default)]
    symbol_links: Vec<SymbolLink>,
    #[serde(default)]
    diagnostics: BTreeMap<String, Option<Severity>>,
    #[serde(default)]
    deny_warnings: bool,
    #[serde(default)]
    messages: MessageSettings,
    #[serde(default)]
    outputs: Outputs,
}

pub(super) fn site_settings(path: &Path) -> Result<grain_site::Settings> {
    let value: serde_json::Value = load::read_config(path)?;
    let _: Config = serde_json::from_value(value.clone())?;
    let mut settings: grain_site::Settings = serde_json::from_value(
        value
            .get("site")
            .cloned()
            .context("configuration requires a site object")?,
    )?;
    let parent = path.canonicalize()?.parent().unwrap().to_path_buf();
    if settings.content.is_relative() {
        settings.content = parent.join(settings.content);
    }
    if settings.output.is_relative() {
        settings.output = parent.join(settings.output);
    }
    Ok(settings)
}

pub(super) fn site_config_inputs(path: &Path) -> Result<Vec<PathBuf>> {
    let mut inputs = Vec::new();
    let mut current = path.canonicalize()?;
    loop {
        anyhow::ensure!(
            !inputs.contains(&current),
            "configuration inheritance cycle"
        );
        let value: serde_json::Value = read(&current)?;
        inputs.push(current.clone());
        if let Some(parent) = value.get("extends") {
            current = current
                .parent()
                .unwrap()
                .join(parent.as_str().context("extends must be a path")?)
                .canonicalize()?;
        } else {
            break;
        }
    }
    Ok(inputs)
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Outputs {
    model: Option<ModelOutput>,
    fragments: Option<ModelOutput>,
    types: Option<PathBuf>,
    graph: Option<PathBuf>,
    markdown: Option<DocumentOutput>,
    yaml: Option<DocumentOutput>,
    reports: Vec<ReportOutput>,
    rollups: Vec<RollupOutput>,
    metadata: Option<PathBuf>,
    tsdoc_metadata: Option<PathBuf>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DocumentOutput {
    path: PathBuf,
    #[serde(default)]
    minimum: Release,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ModelOutput {
    path: PathBuf,
    minimum: Option<Release>,
    #[serde(default)]
    include_referenced: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReportOutput {
    path: PathBuf,
    baseline: Option<PathBuf>,
    #[serde(default = "untrimmed")]
    minimum: Release,
    #[serde(default)]
    include_forgotten: bool,
    #[serde(default)]
    no_diagnostics: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RollupOutput {
    package: Option<String>,
    #[serde(default)]
    omit_trimming_comments: bool,
    path: PathBuf,
    #[serde(default = "untrimmed")]
    minimum: Release,
}

fn untrimmed() -> Release {
    Release::Internal
}

fn run_project(path: &Path, config: Config, update: bool, print_model: bool) -> Result<()> {
    let inputs = config.input.into_iter().chain(config.inputs).collect();
    let mut parsers = config.doc_parsers;
    let Batch {
        mut model,
        mut graph,
        typescript,
        ..
    } = doc_parsers::extract(&mut parsers, inputs, path)?;
    for path in config.graphs {
        graph
            .dependencies
            .append(&mut read::<DependencyGraph>(&path)?.dependencies);
    }
    for path in config.models {
        model.packages.append(&mut read_model(&path)?.packages);
    }
    let mut model = doc_parsers::apply(parsers, model, &mut graph)?;
    graph.dependencies.sort();
    graph.dependencies.dedup();
    let mut options = LinkOptions {
        symbol_links: config.symbol_links,
        diagnostics: config.diagnostics,
        ..LinkOptions::default()
    };
    for scope in config.scopes {
        let scope: Scope = scope.parse()?;
        options
            .package_scopes
            .entry(scope.origin)
            .or_default()
            .push(scope.project);
    }
    link(&mut model, &graph, &options)?;
    config.messages.apply(&mut model);

    let diagnostic_result = crate::check_diagnostics(&model, config.deny_warnings);
    if print_model {
        diagnostic_result?;
        if let Some(output) = config.outputs.model
            && let Some(minimum) = output.minimum
        {
            model = grain_core::trim_owned(model, minimum, output.include_referenced);
        }
        return write_json(None, &model);
    }
    let rollups = config
        .outputs
        .rollups
        .iter()
        .map(|output| {
            Ok((
                output,
                rollup_input(&typescript, output.package.as_deref())?,
            ))
        })
        .collect::<Result<Vec<_>>>()?;
    if let Some(output) = config.outputs.model {
        if let Some(minimum) = output.minimum {
            let published = grain_core::trim(&model, minimum, output.include_referenced);
            write_json(Some(&output.path), &published)?;
        } else {
            write_json(Some(&output.path), &model)?;
        }
    }
    if let Some(output) = config.outputs.fragments {
        // Keep the untrimmed model only when another consumer still needs it.
        let needs_full = config.outputs.types.is_some()
            || config.outputs.markdown.is_some()
            || config.outputs.yaml.is_some()
            || !config.outputs.reports.is_empty();
        let mut copy = None;
        if let Some(minimum) = output.minimum {
            let _phase = grain_core::profile::phase("trim");
            if needs_full {
                copy = Some(grain_core::trim(&model, minimum, output.include_referenced));
            } else {
                model = grain_core::trim_owned(model, minimum, output.include_referenced);
            }
        }
        grain_core::write_fragments(copy.as_ref().unwrap_or(&model), &output.path)?;
    }
    if let Some(path) = config.outputs.types {
        crate::inspect::typegen::publish(&model, &path)?;
    }
    if let Some(path) = config.outputs.graph {
        write_json(Some(&path), &graph)?;
    }
    for (output, yaml) in [
        (config.outputs.markdown, false),
        (config.outputs.yaml, true),
    ] {
        if let Some(output) = output {
            render_documents(&model, &output.path, output.minimum, yaml)?;
        }
    }
    let mut report_changes = Vec::new();
    for output in config.outputs.reports {
        let report = render_report(
            &model,
            &ReportOptions {
                minimum_release: output.minimum,
                include_forgotten: output.include_forgotten,
                include_diagnostics: !output.no_diagnostics,
                messages: config.messages.clone(),
            },
        );
        write(Some(&output.path), report.as_bytes())?;
        if let Some(baseline) = output.baseline
            && let Err(error) = review_report(&baseline, &report, update)
        {
            report_changes.push(error.to_string());
        }
    }
    // Large nested signatures own many small allocations. Release independent
    // rows in parallel once all consumers of the model have finished.
    {
        let _phase = grain_core::profile::phase("model.drop");
        for package in model.packages {
            if package.symbols.len() >= 4096 {
                rayon::join(
                    || package.symbols.into_par_iter().for_each(drop),
                    || package.exports.into_par_iter().for_each(drop),
                );
            }
        }
    }
    for (output, options) in rollups {
        let declaration =
            declaration_rollup(options, output.minimum, output.omit_trimming_comments)?;
        write(Some(&output.path), declaration.as_bytes())?;
    }
    if let Some(path) = config.outputs.metadata {
        metadata(Some(&path), false)?;
    }
    if let Some(path) = config.outputs.tsdoc_metadata {
        metadata(Some(&path), true)?;
    }
    if !report_changes.is_empty() {
        bail!("{}", report_changes.join("\n"));
    }
    diagnostic_result
}

fn rollup_input<'a>(
    inputs: &'a [(PackageId, TypeScriptOptions)],
    package: Option<&str>,
) -> Result<&'a TypeScriptOptions> {
    let mut candidates = inputs
        .iter()
        .filter(|(id, _)| package.is_none_or(|name| id.name == name || id.coordinate() == name));
    match (candidates.next(), candidates.next(), package) {
        (Some((_, options)), None, _) => Ok(options),
        (None, _, None) => bail!("declaration rollups require a TypeScript input"),
        (None, _, Some(package)) => bail!("no TypeScript input for rollup package {package}"),
        _ => bail!(
            "multiple TypeScript inputs match a declaration rollup; set its package to an exact coordinate"
        ),
    }
}
