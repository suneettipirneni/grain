mod api_extractor;

use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, bail, ensure};
use clap::{Args, ValueEnum};
use serde_json::{Value, json};

#[derive(Args)]
pub struct InitArgs {
    /// Override detection in mixed-language repositories.
    #[arg(long, value_enum)]
    language: Option<Language>,
    /// Python source file or package directory. Implies Python.
    #[arg(long, conflicts_with = "model")]
    source: Option<PathBuf>,
    /// Start with an existing API model instead of an extractor.
    #[arg(long, conflicts_with = "language")]
    model: Option<PathBuf>,
    /// Import TypeScript inputs from a local API Extractor config in this package.
    #[arg(long, value_name = "FILE", conflicts_with_all = ["language","source","model"])]
    api_extractor: Option<PathBuf>,
    /// Preview the JSON on stdout without creating a file.
    #[arg(long)]
    print: bool,
}

#[derive(Clone, Copy, ValueEnum)]
enum Language {
    Typescript,
    TypescriptWorkspace,
    Rust,
    Python,
}

fn detect() -> Result<Language> {
    let mut choices = Vec::new();
    if Path::new("Cargo.toml").is_file() {
        choices.push(Language::Rust);
    }
    if Path::new("pyproject.toml").is_file() {
        choices.push(Language::Python);
    }
    let package = Path::new("package.json");
    if Path::new("pnpm-workspace.yaml").is_file()
        || (package.is_file()
            && crate::files::read::<Value>(package)?
                .get("workspaces")
                .is_some())
    {
        choices.push(Language::TypescriptWorkspace);
    } else if package.is_file() {
        choices.push(Language::Typescript);
    }
    match choices.as_slice() {
        [language] => Ok(*language),
        [] => bail!(
            "no project detected. Use --source <PYTHON_PATH>, --model <FILE> or --language. See graindoc init --help"
        ),
        _ => bail!(
            "multiple project types detected. Choose one with --language or use --source <PYTHON_PATH>"
        ),
    }
}

fn python(source: Option<PathBuf>) -> Result<Value> {
    let manifest = Path::new("pyproject.toml");
    let doc = if manifest.is_file() {
        fs::read_to_string(manifest)?
            .parse::<toml_edit::DocumentMut>()
            .context("parse pyproject.toml")?
    } else {
        Default::default()
    };
    let field = |key: &str| doc.get("project")?.get(key)?.as_str();
    let source = source
        .or_else(|| {
            let module = field("name")?.replace('-', "_");
            [
                Path::new("src").join(&module),
                PathBuf::from(&module),
                PathBuf::from(format!("{module}.py")),
            ]
            .into_iter()
            .find(|path| path.exists())
        })
        .context(
            "cannot infer the Python package. Pass --source src/my_package or --source module.py",
        )?;
    ensure!(
        source.exists(),
        "Python source {} does not exist",
        source.display()
    );
    let name = field("name")
        .or_else(|| source.file_stem()?.to_str())
        .context("cannot infer package name from source")?;
    Ok(
        json!({"language":"python", "source":source, "name":name, "version":field("version").unwrap_or("0.0.0")}),
    )
}

pub fn run(args: InitArgs) -> Result<()> {
    let path = Path::new("graindoc.json");
    if !args.print
        && let Some(existing) = crate::config::project_file(Path::new("."))?
    {
        bail!(
            "{} already exists. Use graindoc init --print to preview a new configuration",
            existing.display()
        );
    }
    let mut config = json!({"outputs":{"fragments":{"path":"dist/api", "minimum":"public"}}});
    for schema in [
        "./grain.schema.json",
        "./node_modules/@graindoc/cli/grain.schema.json",
    ] {
        if Path::new(schema).is_file() {
            config["$schema"] = json!(schema);
            break;
        }
    }
    if let Some(extractor) = args.api_extractor {
        let mut input = serde_json::to_value(api_extractor::input(&extractor)?)?;
        input["language"] = json!("typescript");
        input["manifest"] = json!("package.json");
        config["input"] = input;
        config["outputs"] = json!({
            "model": {"path": ".grain/api.json"},
            "fragments": {"path": ".grain/fragments", "minimum": "public"}
        });
    } else if let Some(model) = args.model {
        ensure!(model.is_file(), "model {} does not exist", model.display());
        config["models"] = json!([model]);
    } else {
        let language = match (args.language, args.source.is_some()) {
            (None | Some(Language::Python), true) => Language::Python,
            (Some(_), true) => bail!("--source requires Python"),
            (Some(language), false) => language,
            (None, false) => detect()?,
        };
        config["input"] = match language {
            Language::Typescript => json!({"language":"typescript", "manifest":"package.json"}),
            Language::TypescriptWorkspace => json!({"language":"typescript-workspace", "root":"."}),
            Language::Rust => json!({"language":"rust", "manifest":"Cargo.toml"}),
            Language::Python => python(args.source)?,
        };
    }
    if args.print {
        return crate::files::write_json(None, &config);
    }
    let mut temp = tempfile::NamedTempFile::new_in(".")?;
    serde_json::to_writer_pretty(&mut temp, &config)?;
    writeln!(temp)?;
    temp.persist_noclobber(path)
        .context("create graindoc.json without overwriting an existing file")?;
    let output = config["outputs"]["fragments"]["path"].as_str().unwrap();
    eprintln!(
        "Created graindoc.json. Review the input, then run graindoc to generate {output}/manifest.json."
    );
    Ok(())
}
