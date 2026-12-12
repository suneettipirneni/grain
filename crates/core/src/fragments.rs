mod chunks;
mod compact;
mod overview;
mod prefetch;
mod routes;

use std::{collections::BTreeMap, fs, io::Write, path::Path};

use anyhow::{Context, Result, ensure};
use grain_model::{
    ApiModel, Diagnostic, Export, Package, PackageId, Release, Symbol, SymbolId, Visibility,
};
use serde::Serialize;

const FRAGMENT_VERSION: u32 = 1;

#[derive(Serialize)]
struct Manifest<'a> {
    fragment_version: u32,
    format_version: u32,
    packages: Vec<PackageEntry<'a>>,
}

#[derive(Serialize)]
struct PackageEntry<'a> {
    id: &'a PackageId,
    meta: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    index: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    prefetch: Option<prefetch::Hints>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    routes: BTreeMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    overview: Option<String>,
}

#[derive(Serialize)]
struct PackageIndex<'a> {
    id: &'a PackageId,
    language: &'a str,
    exports: &'a [Export],
    diagnostics: &'a [Diagnostic],
    extensions: &'a BTreeMap<String, serde_json::Value>,
    symbols: Vec<SymbolIndex<'a>>,
    chunks: Vec<String>,
}

#[derive(Clone, Serialize)]
struct SymbolIndex<'a> {
    id: &'a SymbolId,
    name: &'a str,
    kind: &'a str,
    path: &'a [String],
    #[serde(skip_serializing_if = "Option::is_none")]
    parent: Option<&'a SymbolId>,
    visibility: Visibility,
    release: Release,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    hidden: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    overload: Option<u32>,
    chunk: usize,
}

/// Write compact JSON fragments and publish their manifest after all fragments exist.
pub fn write_fragments(model: &ApiModel, directory: &Path) -> Result<()> {
    write_package_fragments(model, directory, Layout::Http)
}

/// Write the same declaration chunks and complete package metadata for local server reads.
/// HTTP clients additionally benefit from the optional overview, route and prefetch indexes.
pub fn write_local_fragments(model: &ApiModel, directory: &Path) -> Result<()> {
    write_package_fragments(model, directory, Layout::Local)
}

/// Write one compact index for the matching registry server. This private
/// cache omits the legacy metadata required by older clients and publishers.
pub fn write_registry_cache(model: &ApiModel, directory: &Path) -> Result<()> {
    write_package_fragments(model, directory, Layout::Registry)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Layout {
    Http,
    Local,
    Registry,
}

fn write_package_fragments(model: &ApiModel, directory: &Path, layout: Layout) -> Result<()> {
    let _phase = crate::profile::phase("fragments.write");
    ensure!(
        model.format_version == grain_model::FORMAT_VERSION,
        "unsupported Grain model format {}",
        model.format_version
    );
    fs::create_dir_all(directory.join("chunks"))?;
    fs::create_dir_all(directory.join("packages"))?;
    let mut packages: Vec<_> = model.packages.iter().collect();
    packages.sort_by_key(|package| &package.id);
    let packages = packages
        .into_iter()
        .map(|package| package_index(package, directory, layout))
        .collect::<Result<_>>()?;
    let manifest = Manifest {
        fragment_version: FRAGMENT_VERSION,
        format_version: model.format_version,
        packages,
    };
    atomic_write(
        &directory.join("manifest.json"),
        &serde_json::to_vec(&manifest)?,
    )?;
    Ok(())
}

fn package_index<'a>(
    package: &'a Package,
    directory: &Path,
    layout: Layout,
) -> Result<PackageEntry<'a>> {
    let mut sorted: Vec<&Symbol> = package.symbols.iter().collect();
    sorted.sort_by_key(|symbol| &symbol.id);
    let chunks = chunks::write_chunks(&sorted, directory)?;
    let index = PackageIndex {
        id: &package.id,
        language: &package.language,
        exports: &package.exports,
        diagnostics: &package.diagnostics,
        extensions: &package.extensions,
        symbols: sorted
            .into_iter()
            .map(|symbol| SymbolIndex {
                id: &symbol.id,
                name: &symbol.name,
                kind: &symbol.kind,
                path: &symbol.path,
                parent: symbol.parent.as_ref(),
                visibility: symbol.visibility,
                release: symbol.release,
                hidden: symbol.hidden,
                overload: symbol.overload,
                chunk: chunks.assignments[&symbol.id],
            })
            .collect(),
        chunks: chunks.files,
    };
    if layout == Layout::Registry {
        let bytes = serde_json::to_vec(&compact::PackageIndex::registry(&index))?;
        return Ok(PackageEntry {
            id: &package.id,
            meta: write_fragment_bytes(directory, "packages", &bytes)?,
            index: None,
            prefetch: None,
            routes: BTreeMap::new(),
            overview: None,
        });
    }
    let write_meta = || -> Result<_> {
        let bytes = serde_json::to_vec(&index)?;
        let path = write_fragment_bytes(directory, "packages", &bytes)?;
        Ok((path, bytes.len()))
    };
    let encode_compact = || serde_json::to_vec(&compact::PackageIndex::new(&index));
    // Large local packages expose two independent encodings of the same index.
    // Publish the legacy index while the requesting thread builds the compact one.
    let parallel = layout == Layout::Local
        && index.symbols.len() >= 4096
        && std::thread::available_parallelism().is_ok_and(|cores| cores.get() > 1);
    let ((meta, meta_len), compact) = if parallel {
        std::thread::scope(|scope| -> Result<_> {
            let Ok(worker) = std::thread::Builder::new().spawn_scoped(scope, write_meta) else {
                return Ok((write_meta()?, encode_compact()?));
            };
            let compact = encode_compact();
            let meta = worker
                .join()
                .map_err(|_| anyhow::anyhow!("package index writer panicked"))?;
            Ok((meta?, compact?))
        })?
    } else {
        (write_meta()?, encode_compact()?)
    };
    let compact_path = (compact.len() < meta_len)
        .then(|| write_fragment_bytes(directory, "packages", &compact))
        .transpose()?;
    if layout == Layout::Local {
        return Ok(PackageEntry {
            id: &package.id,
            meta,
            index: compact_path,
            prefetch: None,
            routes: BTreeMap::new(),
            overview: None,
        });
    }
    let prefetch = prefetch::hints(package, &index);
    let routes = routes::write(package, &index, prefetch.as_ref(), compact.len(), directory)?;
    let overview = overview::write(&index, compact.len(), directory)?;
    Ok(PackageEntry {
        id: &package.id,
        meta,
        index: compact_path,
        prefetch,
        routes,
        overview,
    })
}

fn write_fragment_bytes(directory: &Path, folder: &str, bytes: &[u8]) -> Result<String> {
    // The digest names immutable files. Check previously written bytes before reuse.
    let hash = digest(bytes);
    let relative = format!("{folder}/{hash:016x}-{}.json", bytes.len());
    let path = directory.join(&relative);
    let file = temporary(&path, bytes)?;
    match file.persist_noclobber(&path) {
        Ok(_) => {}
        Err(error) if error.error.kind() == std::io::ErrorKind::AlreadyExists => {
            ensure!(
                fs::read(&path)? == bytes,
                "fragment collision at {}",
                path.display()
            );
        }
        Err(error) => return Err(error).with_context(|| format!("publish {}", path.display())),
    }
    Ok(relative)
}

fn digest(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf29ce484222325u64, |hash, byte| {
        (hash ^ u64::from(*byte)).wrapping_mul(0x100000001b3)
    })
}

fn temporary(path: &Path, bytes: &[u8]) -> Result<tempfile::NamedTempFile> {
    let directory = path.parent().context("fragment needs a parent directory")?;
    let mut file = tempfile::NamedTempFile::new_in(directory)?;
    file.write_all(bytes)?;
    Ok(file)
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<()> {
    temporary(path, bytes)?
        .persist(path)
        .with_context(|| format!("publish {}", path.display()))?;
    Ok(())
}
