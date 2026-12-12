mod config;
mod files;
mod options;
mod outputs;
mod registry;
mod site;

use anyhow::{Context, Result, bail};
use clap::Parser;
use grain_core::{
    Extractor, PackageResolver, ResolverProject, link, model, render_report, review_report,
};
use grain_extractor_rust::RustExtractor;
use grain_model::{ApiModel, DependencyGraph, Severity};
use grain_resolver::CargoOptions;

use files::{read, write, write_json};
use options::{Cli, Command, LinkArgs};

fn main() -> Result<()> {
    match Cli::parse().command {
        Command::Build(args) => site::build(&args, false)?,
        Command::Check(args) => site::build(&args, true)?,
        Command::Dev { site, port } => site::dev(site, port)?,
        Command::Run { config, update } => config::run(&config, update)?,
        Command::Registry(args) => registry::run(args)?,
        Command::Extract {
            rust,
            output,
            graph,
        } => {
            let extraction = RustExtractor.extract(&grain_extractor_rust::RustOptions {
                cargo: CargoOptions {
                    manifest: rust.manifest_path,
                    toolchain: Some(rust.toolchain),
                    locked: !rust.unlocked,
                    offline: rust.offline,
                    features: rust.features,
                    all_features: rust.all_features,
                    no_default_features: rust.no_default_features,
                    target: rust.target,
                },
                package: rust.package,
                fresh: rust.fresh,
            })?;
            if let Some(graph) = graph {
                write_json(Some(&graph), &extraction.dependencies)?;
            }
            let mut model = model(vec![extraction.package]);
            link(&mut model, &extraction.dependencies, &Default::default())?;
            write_json(output.as_deref(), &model)?;
        }
        Command::ExtractPython {
            source,
            name,
            version,
            output,
        } => {
            let extraction = grain_extractor_python::PythonExtractor.extract(
                &grain_extractor_python::PythonOptions {
                    source,
                    name,
                    version,
                    sha256: None,
                },
            )?;
            let mut model = model(vec![extraction.package]);
            link(&mut model, &extraction.dependencies, &Default::default())?;
            write_json(output.as_deref(), &model)?;
        }
        Command::ExtractTypescript {
            manifest,
            entry,
            tsconfig,
            typescript,
            output,
        } => {
            let extraction = grain_extractor_typescript::TypeScriptExtractor.extract(
                &grain_extractor_typescript::TypeScriptOptions {
                    manifest,
                    entry,
                    tsconfig,
                    typescript,
                    bundle: Vec::new(),
                    entry_points: Vec::new(),
                },
            )?;
            let mut model = model(vec![extraction.package]);
            link(&mut model, &extraction.dependencies, &Default::default())?;
            write_json(output.as_deref(), &model)?;
        }
        Command::Resolve {
            manager,
            root,
            unlocked,
            offline,
            output,
        } => {
            let root = root
                .canonicalize()
                .with_context(|| format!("find {}", root.display()))?;
            let graph = grain_resolver::Manager::from(manager).resolve(&ResolverProject {
                root,
                locked: !unlocked,
                offline,
            })?;
            write_json(output.as_deref(), &graph)?;
        }
        Command::Link(args) => {
            let LinkArgs {
                models,
                graphs,
                output,
                scope,
                diagnostics,
                messages,
                deny_warnings,
            } = args;
            let mut linked = model(Vec::new());
            let mut reader = files::JsonReader::batch();
            for path in models {
                let mut input: ApiModel = reader.read(&path)?;
                anyhow::ensure!(
                    input.format_version == linked.format_version,
                    "unsupported Grain format {} in {}",
                    input.format_version,
                    path.display()
                );
                linked.packages.append(&mut input.packages);
            }
            let mut graph = DependencyGraph::default();
            for path in graphs {
                graph
                    .dependencies
                    .append(&mut reader.read::<DependencyGraph>(&path)?.dependencies);
            }
            drop(reader);
            let mut options = grain_core::LinkOptions::default();
            if let Some(path) = diagnostics {
                options.diagnostics = read(&path)?;
            }
            for scope in scope {
                options
                    .package_scopes
                    .entry(scope.origin)
                    .or_default()
                    .push(scope.project);
            }
            link(&mut linked, &graph, &options)?;
            outputs::read_messages(messages.as_deref())?.apply(&mut linked);
            let failed =
                linked
                    .packages
                    .iter()
                    .flat_map(|pkg| &pkg.diagnostics)
                    .any(|diagnostic| {
                        diagnostic.severity == Severity::Error
                            || deny_warnings && diagnostic.severity == Severity::Warning
                    });
            write_json(output.as_deref(), &linked)?;
            if failed {
                bail!("Grain reported diagnostics above the allowed severity");
            }
        }
        Command::Rollup {
            manifest,
            entry,
            tsconfig,
            typescript,
            minimum,
            bundle,
            omit_trimming_comments,
            output,
        } => {
            let declaration = grain_extractor_typescript::declaration_rollup(
                &grain_extractor_typescript::TypeScriptOptions {
                    manifest,
                    entry,
                    tsconfig,
                    typescript,
                    bundle,
                    entry_points: Vec::new(),
                },
                minimum.into(),
                omit_trimming_comments,
            )?;
            write(output.as_deref(), declaration.as_bytes())?;
        }
        Command::Trim {
            model,
            minimum,
            include_referenced,
            output,
        } => {
            let model = outputs::read_model(&model)?;
            let model = grain_core::trim(&model, minimum.into(), include_referenced);
            write_json(output.as_deref(), &model)?;
        }
        Command::Fragment { model, output } => {
            grain_core::write_fragments(&outputs::read_model(&model)?, &output)?;
        }
        Command::Markdown {
            input,
            output,
            minimum,
        } => {
            outputs::documents(&input, &output, minimum.into(), false)?;
        }
        Command::Yaml {
            input,
            output,
            minimum,
        } => {
            outputs::documents(&input, &output, minimum.into(), true)?;
        }
        Command::Metadata { output, tsdoc } => outputs::metadata(output.as_deref(), tsdoc)?,
        Command::Report {
            model,
            baseline,
            update,
            output,
            minimum,
            include_forgotten,
            no_diagnostics,
            messages,
        } => {
            let model = outputs::read_model(&model)?;
            let report = render_report(
                &model,
                &grain_core::ReportOptions {
                    minimum_release: minimum.into(),
                    include_forgotten,
                    include_diagnostics: !no_diagnostics,
                    messages: outputs::read_messages(messages.as_deref())?,
                },
            );
            if let Some(baseline) = baseline {
                if let Some(output) = &output {
                    anyhow::ensure!(
                        output != &baseline,
                        "report output and baseline must differ"
                    );
                    write(Some(output), report.as_bytes())?;
                }
                review_report(&baseline, &report, update)?;
            } else {
                write(output.as_deref(), report.as_bytes())?;
            }
        }
    }
    Ok(())
}
