//! A package's root navigation does not need every member or diagnostic.
use std::{
    collections::{BTreeSet, HashMap, HashSet},
    path::Path,
};

use anyhow::Result;
use grain_model::{Export, Release, SymbolId};

use super::{
    PackageIndex, SymbolIndex, compact, routes::compact_chunk_table, write_fragment_bytes,
};

pub(super) fn write(
    index: &PackageIndex<'_>,
    full_bytes: usize,
    directory: &Path,
) -> Result<Option<String>> {
    let summaries: HashMap<_, _> = index
        .symbols
        .iter()
        .map(|symbol| (symbol.id, symbol))
        .collect();
    let mut selected = BTreeSet::new();
    let mut points = HashMap::new();
    for (number, export) in index.exports.iter().enumerate() {
        if export.path.len() <= 1 {
            selected.insert(number);
        }
        if export.glob {
            continue;
        }
        let key = serde_json::to_string(&export.entry_point)?;
        let release = effective_release(export, &summaries);
        let best = points.entry(key).or_insert_with(|| {
            // Preserve entry-point order, even if its first export is nested or hidden.
            selected.insert(number);
            (release, number)
        });
        if release > best.0 {
            *best = (release, number);
        }
    }
    // The most visible representative preserves entry-point filtering at every tier.
    selected.extend(points.values().map(|(_, number)| number));
    let exports: Vec<_> = selected
        .into_iter()
        .map(|number| index.exports[number].clone())
        .collect();
    let mut retained = HashSet::new();
    for export in &exports {
        let mut target = export.target.target.as_ref();
        while let Some(id) = target {
            if !retained.insert(id) {
                break;
            }
            target = summaries.get(id).and_then(|symbol| symbol.parent);
        }
    }
    let mut symbols: Vec<_> = index
        .symbols
        .iter()
        .filter(|symbol| retained.contains(symbol.id))
        .cloned()
        .collect();
    let chunks = compact_chunk_table(&mut symbols, &index.chunks);
    let overview = PackageIndex {
        id: index.id,
        language: index.language,
        exports: &exports,
        diagnostics: &[],
        extensions: index.extensions,
        symbols,
        chunks,
    };
    let bytes = serde_json::to_vec(&compact::PackageIndex::new(&overview))?;
    if bytes.len() * 2 >= full_bytes {
        return Ok(None);
    }
    write_fragment_bytes(directory, "packages", &bytes).map(Some)
}

fn effective_release(
    export: &Export,
    symbols: &HashMap<&SymbolId, &SymbolIndex<'_>>,
) -> Option<Release> {
    let mut release = export.release.unwrap_or(Release::Public);
    let mut current = export.target.target.as_ref();
    let mut visited = HashSet::new();
    while let Some(symbol) = current.and_then(|id| symbols.get(id)) {
        if symbol.hidden || !visited.insert(symbol.id) {
            return None;
        }
        release = release.min(symbol.release);
        current = symbol.parent;
    }
    Some(release)
}
