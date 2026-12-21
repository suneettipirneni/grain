mod chunks;
mod compact;
mod encoding;
mod overview;
mod prefetch;
mod routes;

use std::{
    collections::{BTreeMap, HashMap},
    fs,
    io::Write,
    path::Path,
};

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
    #[serde(skip)]
    numbers: HashMap<&'a SymbolId, usize>,
    symbols: Vec<SymbolIndex<'a>>,
    chunks: Vec<String>,
}

impl<'a> PackageIndex<'a> {
    fn symbol(&self, id: &SymbolId) -> Option<&SymbolIndex<'a>> {
        self.numbers.get(id).map(|&i| &self.symbols[i])
    }

    // Filtered views have their own dense row numbers.
    fn renumber(symbols: &[SymbolIndex<'a>]) -> HashMap<&'a SymbolId, usize> {
        symbols.iter().enumerate().map(|(i, s)| (s.id, i)).collect()
    }
}

#[derive(Clone, Serialize)]
struct SymbolIndex<'a> {
    #[serde(skip)]
    native: &'a Symbol,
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
    if model.packages.is_empty() {
        fs::create_dir_all(directory.join("chunks"))?;
    }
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
    let http_indexes = layout == Layout::Http;
    let mut sorted: Vec<&Symbol> = package.symbols.iter().collect();
    sorted.sort_by_key(|symbol| &symbol.id);
    let publish = || {
        let _time = crate::profile::phase("fragments.chunks");
        chunks::publish(&sorted, directory)
    };
    let parallel = sorted.len() >= 4096;
    let prefix = || {
        (layout != Layout::Registry)
            .then(|| encoding::Prefix::encode(package))
            .transpose()
    };
    let group = || http_indexes.then(|| prefetch::group(&package.exports));
    let (chunks, (prefix, groups)) = if parallel {
        rayon::join(publish, || rayon::join(prefix, group))
    } else {
        (publish(), (prefix(), group()))
    };
    let (chunks, prefix) = (chunks?, prefix?);
    let index = PackageIndex {
        id: &package.id,
        language: &package.language,
        exports: &package.exports,
        diagnostics: &package.diagnostics,
        extensions: &package.extensions,
        symbols: sorted
            .into_iter()
            .enumerate()
            .map(|(row, symbol)| SymbolIndex {
                native: symbol,
                id: &symbol.id,
                name: &symbol.name,
                kind: &symbol.kind,
                path: &symbol.path,
                parent: symbol.parent.as_ref(),
                visibility: symbol.visibility,
                release: symbol.release,
                hidden: symbol.hidden,
                overload: symbol.overload,
                chunk: chunks.assignments[row],
            })
            .collect(),
        numbers: chunks.numbers,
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
    let prefix = prefix.expect("HTTP and local indexes include metadata");
    let write_meta = || -> Result<_> {
        let _time = crate::profile::phase("fragments.metadata");
        let (bytes, hash) = prefix.metadata(&index)?;
        let path = write_hashed_fragment(directory, "packages", &bytes, hash)?;
        Ok((path, bytes.len()))
    };

    let encode_compact = || {
        let _time = crate::profile::phase("fragments.compact");
        compact::PackageIndex::new(&index).encode(&prefix)
    };
    let hints = || {
        let _time = crate::profile::phase("fragments.prefetch");
        groups.and_then(|groups| prefetch::hints(&index, groups))
    };
    // The HTTP size thresholds depend on the compact encoding only. Overlap
    // the full index write with the entire compact and HTTP publication path.
    let views = || -> Result<_> {
        let (bytes, prefetch) = if parallel && http_indexes {
            rayon::join(encode_compact, hints)
        } else {
            (encode_compact(), hints())
        };
        let bytes = bytes?;
        let size = bytes.len();
        let overview = || {
            let _time = crate::profile::phase("fragments.overview");
            overview::write(&index, &prefix, size, directory)
        };
        let routes = || {
            let _time = crate::profile::phase("fragments.routes");
            routes::write(&index, &prefix, prefetch.as_ref(), size, directory)
        };
        let (hash, routes, overview) = if !http_indexes {
            (digest(&bytes), BTreeMap::new(), None)
        } else if parallel {
            let (hash, (r, o)) = rayon::join(|| digest(&bytes), || rayon::join(routes, overview));
            (hash, r?, o?)
        } else {
            (digest(&bytes), routes()?, overview()?)
        };
        Ok((bytes, hash, prefetch, routes, overview))
    };
    let (meta, views) = if parallel {
        rayon::join(write_meta, views)
    } else {
        (write_meta(), views())
    };
    let (meta, meta_len) = meta?;
    let (compact, hash, prefetch, routes, overview) = views?;
    let compact_path = (compact.len() < meta_len)
        .then(|| write_hashed_fragment(directory, "packages", &compact, hash))
        .transpose()?;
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
    write_hashed_fragment(directory, folder, bytes, digest(bytes))
}

fn write_hashed_fragment(
    directory: &Path,
    folder: &str,
    bytes: &[u8],
    hash: u64,
) -> Result<String> {
    let relative = format!("{folder}/{hash:016x}-{}.json", bytes.len());
    let path = directory.join(&relative);
    // Existing immutable fragments are common on incremental publications.
    // Verify the bytes before reusing an address, including on a concurrent write.
    if let Ok(previous) = fs::read(&path) {
        ensure!(
            previous == bytes,
            "fragment collision at {}",
            path.display()
        );
        return Ok(relative);
    }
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
    extend_digest(0xcbf29ce484222325u64, bytes)
}

fn extend_digest(initial: u64, bytes: &[u8]) -> u64 {
    bytes.iter().fold(initial, |hash, byte| {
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
