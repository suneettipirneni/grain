pub(crate) mod typegen;

use std::{
    collections::{HashMap, HashSet},
    fmt::Write,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, ensure};
use clap::Args;
use grain_model::{EntryPoint, Export, FORMAT_VERSION, PackageId, Release, SymbolId};
use serde::{Deserialize, Serialize};

use crate::{
    files::{read, write, write_json},
    options::ReleaseArg,
};

#[derive(Args)]
#[command(
    after_help = "Examples:\n  graindoc inspect\n  graindoc inspect --package @example/catalog\n  graindoc inspect --symbol Book.title\n  graindoc inspect model.json --symbol findBook --overload 2 --json"
)]
pub struct InspectArgs {
    /// Saved API model.
    #[arg(default_value = "dist/api/model.json")]
    input: PathBuf,
    /// List exports for a unique name or exact ecosystem:name@version.
    #[arg(short, long, value_name = "NAME")]
    package: Option<String>,
    /// Show signatures and summaries for an exported path, e.g. Book.title.
    #[arg(short, long, value_name = "PATH")]
    symbol: Option<String>,
    /// Select one overload number from the matching declarations.
    #[arg(long, requires = "symbol")]
    overload: Option<u32>,
    /// Filter by release level, including enclosing declarations.
    #[arg(long, value_enum, default_value = "public")]
    minimum: ReleaseArg,
    /// Emit a JSON array for use in scripts.
    #[arg(long)]
    json: bool,
}

#[derive(Deserialize)]
struct Dataset<P> {
    format_version: u32,
    packages: Vec<P>,
}

#[derive(Deserialize)]
struct Index {
    id: PackageId,
    exports: Vec<Export>,
    symbols: Vec<Summary>,
}

#[derive(Deserialize)]
struct Summary {
    id: SymbolId,
    kind: String,
    overload: Option<u32>,
    parent: Option<SymbolId>,
    release: Release,
    #[serde(default)]
    hidden: bool,
    signature: Option<Excerpt>,
    documentation: Option<Documentation>,
}

#[derive(Deserialize)]
struct Excerpt {
    text: String,
}
#[derive(Deserialize)]
struct Documentation {
    summary: String,
}

#[derive(Serialize, PartialOrd, Ord, PartialEq, Eq)]
struct Row<'a> {
    package: String,
    path: &'a [String],
    #[serde(skip_serializing_if = "Option::is_none")]
    entry_point: Option<&'a EntryPoint>,
    kind: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    overload: Option<u32>,
    id: &'a SymbolId,
    #[serde(skip_serializing_if = "Option::is_none")]
    signature: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    summary: Option<String>,
}

fn select(args: &InspectArgs, ids: Vec<&PackageId>) -> Result<Option<PackageId>> {
    let mut coordinates: Vec<_> = ids.iter().map(|id| id.coordinate()).collect();
    coordinates.sort();
    let Some(name) = &args.package else {
        if args.symbol.is_none() {
            if args.json {
                write_json(None, &coordinates)?;
            } else {
                for coordinate in coordinates {
                    write(None, format!("{coordinate}\n").as_bytes())?;
                }
            }
        }
        return Ok(None);
    };
    let matches: Vec<_> = ids
        .into_iter()
        .filter(|id| id.coordinate() == *name || id.name == *name)
        .collect();
    ensure!(
        !matches.is_empty(),
        "unknown package {name:?}. Available packages: {}",
        coordinates.join(", ")
    );
    ensure!(
        matches.len() == 1,
        "ambiguous package {name:?}. Pass --package with one of {}",
        matches
            .iter()
            .map(|id| id.coordinate())
            .collect::<Vec<_>>()
            .join(", ")
    );
    Ok(Some(matches[0].clone()))
}

fn indexes(input: &Path) -> Result<Vec<Index>> {
    let model: Dataset<Index> = read(input)?;
    ensure!(
        model.format_version == FORMAT_VERSION,
        "unsupported Graindoc format {}",
        model.format_version
    );
    Ok(model.packages)
}

pub fn run(args: InspectArgs) -> Result<()> {
    let input = args.input.canonicalize().with_context(|| {
        format!(
            "cannot find {}. Run grain first or pass a model file",
            args.input.display()
        )
    })?;
    let listing = args.package.is_none() && args.symbol.is_none();
    let packages = indexes(&input)?;
    let selected = select(&args, packages.iter().map(|p| &p.id).collect())?;
    if listing {
        return Ok(());
    }
    inspect(&args, &packages, selected.as_ref())
}

type Symbols<'a> = HashMap<&'a SymbolId, (&'a Index, &'a Summary)>;

fn exposed<'a>(
    export: &Export,
    symbols: &Symbols<'a>,
    minimum: Release,
) -> Option<(&'a Index, &'a Summary)> {
    let id = visible_target(export, minimum, |id| {
        let (_, symbol) = symbols.get(id)?;
        Some((symbol.hidden, symbol.release, symbol.parent.as_ref()))
    })?;
    symbols.get(id).copied()
}

// Share public surface filtering between full project models and on-disk
// indexes without cloning signatures or documentation into another model.
fn visible_target<'a, 's>(
    export: &'a Export,
    minimum: Release,
    lookup: impl Fn(&SymbolId) -> Option<(bool, Release, Option<&'s SymbolId>)>,
) -> Option<&'a SymbolId> {
    if export.glob || export.release.unwrap_or_default() < minimum {
        return None;
    }
    let id = export.target.target.as_ref()?;
    let mut item = lookup(id)?;
    let mut seen = HashSet::new();
    loop {
        let (hidden, release, parent) = item;
        if hidden || release < minimum {
            return None;
        }
        let Some(parent) = parent else { break };
        if !seen.insert(parent) {
            return None;
        }
        let Some(next) = lookup(parent) else { break };
        item = next;
    }
    Some(id)
}

fn inspect(args: &InspectArgs, packages: &[Index], selected: Option<&PackageId>) -> Result<()> {
    let symbols: Symbols = packages
        .iter()
        .flat_map(|pkg| pkg.symbols.iter().map(move |s| (&s.id, (pkg, s))))
        .collect();
    let mut rows = Vec::new();
    let mut choices = Vec::new();
    let mut overloads = Vec::new();
    let minimum = args.minimum.into();
    for pkg in packages {
        if selected.is_some_and(|id| *id != pkg.id) {
            continue;
        }
        for export in &pkg.exports {
            let Some((_, symbol)) = exposed(export, &symbols, minimum) else {
                continue;
            };
            if let Some(query) = &args.symbol {
                let path = display_path(&export.path);
                if *query != path {
                    if choices.len() < 8 && !choices.contains(&path) {
                        choices.push(path);
                    }
                    continue;
                }
                if args.overload.is_some() && args.overload != symbol.overload {
                    overloads.push(symbol.overload.map_or_else(
                        || "omit --overload".to_owned(),
                        |n| format!("--overload {n}"),
                    ));
                    continue;
                }
            }
            let mut row = Row {
                package: pkg.id.coordinate(),
                path: &export.path,
                entry_point: export.entry_point.as_ref(),
                id: &symbol.id,
                kind: &symbol.kind,
                overload: symbol.overload,
                signature: None,
                summary: None,
            };
            if args.symbol.is_some() {
                row.signature = Some(
                    symbol
                        .signature
                        .as_ref()
                        .context("missing signature")?
                        .text
                        .clone(),
                );
                row.summary = Some(
                    symbol
                        .documentation
                        .as_ref()
                        .context("missing documentation")?
                        .summary
                        .clone(),
                );
            }
            rows.push(row);
        }
    }
    if let Some(query) = &args.symbol
        && rows.is_empty()
    {
        let hint = if !overloads.is_empty() {
            overloads.sort();
            overloads.dedup();
            format!("Try {}", overloads.join(" or "))
        } else if choices.is_empty() {
            "No exports match the package and release filters".to_owned()
        } else {
            format!("Available paths include {}", choices.join(", "))
        };
        anyhow::bail!("no matching declaration for {query:?}. {hint}");
    }
    rows.sort();
    rows.dedup();
    if args.json {
        return write_json(None, &rows);
    }
    let mut output = String::new();
    for row in rows {
        let path = display_path(row.path);
        write!(output, "{}  {path}  {}", row.package, row.kind)?;
        if let Some(n) = row.overload {
            write!(output, "  --overload {n}")?;
        }
        if let Some(entry) = row.entry_point {
            write!(output, "  from {}", entry.label())?;
        }
        writeln!(output)?;
        for text in [row.signature, row.summary]
            .into_iter()
            .flatten()
            .filter(|s| !s.is_empty())
        {
            writeln!(output, "  {text}")?;
        }
    }
    write(None, output.as_bytes())
}

fn display_path(path: &[String]) -> String {
    if path.is_empty() {
        ".".to_owned()
    } else {
        path.join(".")
    }
}
