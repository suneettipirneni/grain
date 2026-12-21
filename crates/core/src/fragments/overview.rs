//! A package's root navigation does not need every member or diagnostic.
use std::{collections::HashSet, path::Path};

use anyhow::Result;
use grain_model::{Export, Release};

use super::{PackageIndex, compact, routes::compact_chunk_table, write_fragment_bytes};

pub(super) fn write(
    index: &PackageIndex<'_>,
    prefix: &super::encoding::Prefix,
    full_bytes: usize,
    directory: &Path,
) -> Result<Option<String>> {
    let mut selected = vec![false; index.exports.len()];
    let mut points = std::collections::BTreeMap::new();
    for (number, export) in index.exports.iter().enumerate() {
        if export.path.len() <= 1 {
            selected[number] = true;
        }
        if export.glob {
            continue;
        }
        let key = &export.entry_point;

        let best = points.entry(key).or_insert_with(|| {
            // Preserve entry-point order, even if its first export is nested or hidden.
            selected[number] = true;
            (None, number)
        });
        // No later export can outrank a public representative.
        if best.0 == Some(Release::Public) {
            continue;
        }
        let release = effective_release(export, index);
        if release > best.0 {
            *best = (release, number);
        }
    }
    // The most visible representative preserves entry-point filtering at every tier.
    for &(_, number) in points.values() {
        selected[number] = true;
    }
    let exports = index
        .exports
        .iter()
        .enumerate()
        .filter(|(i, _)| selected[*i]);
    let mut retained = vec![false; index.symbols.len()];
    for (_, export) in exports.clone() {
        let mut target = export.target.target.as_ref();
        while let Some(&row) = target.and_then(|id| index.numbers.get(id)) {
            if std::mem::replace(&mut retained[row], true) {
                break;
            }
            target = index.symbols[row].parent;
        }
    }
    let mut symbols: Vec<_> = index
        .symbols
        .iter()
        .zip(retained)
        .filter_map(|(s, keep)| keep.then_some(s))
        .cloned()
        .collect();
    let chunks = compact_chunk_table(&mut symbols, &index.chunks);
    let overview = PackageIndex {
        id: index.id,
        language: index.language,
        exports: &[],
        diagnostics: &[],
        extensions: index.extensions,
        numbers: PackageIndex::renumber(&symbols),
        symbols,
        chunks,
    };
    let bytes = compact::PackageIndex::select(&overview, exports).encode(prefix)?;
    if bytes.len() * 2 >= full_bytes {
        return Ok(None);
    }
    write_fragment_bytes(directory, "packages", &bytes).map(Some)
}

fn effective_release(export: &Export, index: &PackageIndex<'_>) -> Option<Release> {
    let mut release = export.release.unwrap_or(Release::Public);
    let mut current = export.target.target.as_ref();
    let mut visited = HashSet::new();
    while let Some(symbol) = current.and_then(|id| index.symbol(id)) {
        if symbol.hidden || !visited.insert(symbol.id) {
            return None;
        }
        release = release.min(symbol.release);
        current = symbol.parent;
    }
    Some(release)
}
