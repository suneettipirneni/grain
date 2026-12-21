#[global_allocator]
static ALLOCATOR: mimalloc::MiMalloc = mimalloc::MiMalloc;

mod config;
mod files;
mod init;
mod inspect;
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

use files::{read, write, write_json};
use options::{Cli, Command, LinkArgs};

fn main() -> Result<()> {
    let cli = Cli::parse();
    match cli.command.unwrap_or(Command::Run(cli.project)) {
        Command::Schema => write(None, include_bytes!("../grain.schema.json"))?,
        Command::Init(args) => init::run(args)?,
        Command::Typegen(args) => inspect::typegen::run(args)?,
        Command::Inspect(args) => inspect::run(args)?,
        Command::Build(args) => site::build(&args, false)?,
        Command::Check(args) => site::build(&args, true)?,
        Command::Dev { site, port } => site::dev(site, port)?,
        Command::Run(args) => config::run(args)?,
        Command::Registry(args) => registry::run(args)?,
        Command::Extract {
            rust,
            output,
            graph,
        } => {
            let extraction = RustExtractor.extract(&rust.into_options()?)?;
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
            bundle,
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
                    bundle,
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
                    "unsupported Graindoc format {} in {}",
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
            write_json(output.as_deref(), &linked)?;
            check_diagnostics(&linked, deny_warnings)?;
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

fn check_diagnostics(model: &ApiModel, deny_warnings: bool) -> Result<()> {
    let mut count = 0;
    for package in &model.packages {
        for diagnostic in &package.diagnostics {
            if diagnostic.severity != Severity::Error
                && !(deny_warnings && diagnostic.severity == Severity::Warning)
            {
                continue;
            }
            count += 1;
            if count <= 20 {
                let location = diagnostic
                    .source
                    .as_ref()
                    .map(|source| {
                        format!("{}:{}:{} ", source.file, source.start[0], source.start[1])
                    })
                    .unwrap_or_default();
                let level = if diagnostic.severity == Severity::Error {
                    "error"
                } else {
                    "warning"
                };
                eprintln!(
                    "{location}{level}[{}] {}: {}",
                    diagnostic.code,
                    package.id.coordinate(),
                    diagnostic.message
                );
            }
        }
    }
    if count > 20 {
        eprintln!("{} additional diagnostics omitted", count - 20);
    }
    if count > 0 {
        bail!("Graindoc diagnostics above the allowed severity: {count}");
    }
    Ok(())
}
