pub(crate) mod typegen;

use std::{
    collections::{HashMap, HashSet},
    fmt::Write,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, ensure};
use clap::Args;
use grain_model::{EntryPoint, Export, FORMAT_VERSION, PackageId, Release, Symbol, SymbolId};
use serde::{Deserialize, Serialize, de::DeserializeOwned};

use crate::{
    files::{read, write, write_json},
    options::ReleaseArg,
};

#[derive(Args)]
#[command(
    after_help = "Examples:\n  graindoc inspect\n  graindoc inspect --package @example/catalog\n  graindoc inspect --symbol Book.title\n  graindoc inspect model.json --symbol findBook --overload 2 --json"
)]
pub struct InspectArgs {
    /// Generated fragment directory or saved API model.
    #[arg(default_value = "dist/api")]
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
    fragment_version: Option<u32>,
    packages: Vec<P>,
}

#[derive(Deserialize)]
struct Entry {
    id: PackageId,
    meta: String,
}

// Read the same small projection of a model and a fragment index. With
// fragments, declaration text is absent until a specific path is requested.
#[derive(Deserialize)]
struct Index {
    id: PackageId,
    exports: Vec<Export>,
    symbols: Vec<Summary>,
    #[serde(default)]
    chunks: Vec<String>,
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
    chunk: Option<usize>,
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

fn fragment<T: DeserializeOwned>(root: &Path, folder: &str, file: &str) -> Result<T> {
    let valid = file
        .strip_prefix(folder)
        .and_then(|s| s.strip_prefix('/'))
        .and_then(|s| s.strip_suffix(".json"))
        .and_then(|s| s.split_once('-'))
        .is_some_and(|(hash, len)| {
            hash.len() == 16
                && hash.bytes().all(|b| b.is_ascii_hexdigit())
                && !len.is_empty()
                && len.bytes().all(|b| b.is_ascii_digit())
        });
    ensure!(valid, "invalid Graindoc {folder} fragment path {file:?}");
    let path = root
        .join(file)
        .canonicalize()
        .with_context(|| format!("find fragment {file}"))?;
    ensure!(
        path.starts_with(root),
        "fragment {file} is outside {}",
        root.display()
    );
    read(&path)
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

fn manifest(input: &Path) -> Result<Dataset<Entry>> {
    let manifest: Dataset<Entry> = read(&input.join("manifest.json"))?;
    ensure!(
        manifest.format_version == FORMAT_VERSION && manifest.fragment_version == Some(1),
        "unsupported Graindoc manifest in {}",
        input.display()
    );
    Ok(manifest)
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
            "cannot find {}. Run grain first or pass a model file or fragment directory",
            args.input.display()
        )
    })?;
    let listing = args.package.is_none() && args.symbol.is_none();
    let (packages, selected) = if input.is_dir() {
        let manifest = manifest(&input)?;
        let selected = select(&args, manifest.packages.iter().map(|e| &e.id).collect())?;
        if listing {
            return Ok(());
        }
        let mut packages = Vec::new();
        for entry in &manifest.packages {
            if selected.as_ref().is_none_or(|id| *id == entry.id) {
                packages.push(entry.open(&input)?);
            }
        }
        // A linked export can be owned by a dependency. Read its index only
        // when its coordinate appears in the selected package's target IDs.
        if selected.is_some() {
            let owners: HashSet<_> = packages[0]
                .exports
                .iter()
                .filter_map(|e| {
                    e.target
                        .target
                        .as_ref()?
                        .0
                        .split_once('#')
                        .map(|(id, _)| id.to_owned())
                })
                .collect();
            for entry in &manifest.packages {
                if Some(&entry.id) != selected.as_ref() && owners.contains(&entry.id.coordinate()) {
                    packages.push(entry.open(&input)?);
                }
            }
        }
        (packages, selected)
    } else {
        let packages = indexes(&input)?;
        let selected = select(&args, packages.iter().map(|p| &p.id).collect())?;
        if listing {
            return Ok(());
        }
        (packages, selected)
    };
    inspect(&args, &input, &packages, selected.as_ref())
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

fn inspect(
    args: &InspectArgs,
    input: &Path,
    packages: &[Index],
    selected: Option<&PackageId>,
) -> Result<()> {
    let symbols: Symbols = packages
        .iter()
        .flat_map(|pkg| pkg.symbols.iter().map(move |s| (&s.id, (pkg, s))))
        .collect();
    let mut chunks = HashMap::new();
    let mut rows = Vec::new();
    let mut choices = Vec::new();
    let mut overloads = Vec::new();
    let minimum = args.minimum.into();
    for pkg in packages {
        if selected.is_some_and(|id| *id != pkg.id) {
            continue;
        }
        for export in &pkg.exports {
            let Some((owner, symbol)) = exposed(export, &symbols, minimum) else {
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
                let (signature, summary) = symbol.details(input, owner, &mut chunks)?;
                row.signature = Some(signature);
                row.summary = Some(summary);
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

impl Entry {
    fn open(&self, root: &Path) -> Result<Index> {
        let index: Index = fragment(root, "packages", &self.meta)?;
        ensure!(index.id == self.id, "package ID mismatch in {}", self.meta);
        Ok(index)
    }
}

fn display_path(path: &[String]) -> String {
    if path.is_empty() {
        ".".to_owned()
    } else {
        path.join(".")
    }
}

impl Summary {
    fn details<'a>(
        &self,
        input: &Path,
        owner: &'a Index,
        chunks: &mut HashMap<&'a str, Vec<Symbol>>,
    ) -> Result<(String, String)> {
        let Some(chunk) = self.chunk else {
            let signature = self.signature.as_ref().context("missing signature")?;
            let docs = self
                .documentation
                .as_ref()
                .context("missing documentation")?;
            return Ok((signature.text.clone(), docs.summary.clone()));
        };
        ensure!(
            input.is_dir(),
            "unexpected fragment reference in saved model"
        );
        let file = owner
            .chunks
            .get(chunk)
            .context("invalid declaration chunk index")?
            .as_str();
        if let std::collections::hash_map::Entry::Vacant(slot) = chunks.entry(file) {
            slot.insert(fragment(input, "chunks", file)?);
        }
        let body = chunks[file]
            .iter()
            .find(|s| s.id == self.id)
            .context("declaration missing from chunk")?;
        Ok((
            body.signature.text.clone(),
            body.documentation.summary.clone(),
        ))
    }
}
