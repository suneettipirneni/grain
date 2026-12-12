//! Optional bounded page indexes. Declaration bodies stay in their existing chunks.
mod closure;

use std::{collections::BTreeMap, path::Path};

use anyhow::Result;
use grain_model::Package;

use self::closure::DeclarationGraph;
use super::{PackageIndex, SymbolIndex, compact, prefetch, write_fragment_bytes};

pub(super) fn write(
    package: &Package,
    index: &PackageIndex<'_>,
    hints: Option<&prefetch::Hints>,
    full_bytes: usize,
    directory: &Path,
) -> Result<BTreeMap<String, String>> {
    let mut output = BTreeMap::new();
    let Some(hints) = hints else {
        return Ok(output);
    };
    let graph = DeclarationGraph::new(package)?;
    let mut exports_by_path = BTreeMap::<_, Vec<_>>::new();
    for export in index.exports {
        let path: Vec<_> = export
            .path
            .iter()
            .map(|segment| segment.to_ascii_lowercase())
            .collect();
        exports_by_path
            .entry(serde_json::to_string(&path)?)
            .or_default()
            .push(export);
    }
    for key in hints.routes.keys() {
        let Some(roots) = exports_by_path.get(key) else {
            continue;
        };
        // Cross-package reexports and glob expansion use the canonical resolver.
        if roots.iter().any(|export| {
            export.glob
                || !export
                    .target
                    .target
                    .as_ref()
                    .is_some_and(|id| graph.contains(id))
        }) {
            continue;
        }
        let root_ids = roots
            .iter()
            .filter_map(|export| export.target.target.as_ref())
            .collect();
        let kept = graph.page_summaries(root_ids);
        let exports: Vec<_> = index
            .exports
            .iter()
            .filter(|export| {
                // Preserve unresolved exports and the order of every retained local alias.
                export
                    .target
                    .target
                    .as_ref()
                    .is_none_or(|id| !graph.contains(id) || kept.contains(id))
            })
            .cloned()
            .collect();
        let mut symbols: Vec<_> = index
            .symbols
            .iter()
            .filter(|symbol| kept.contains(symbol.id))
            .cloned()
            .collect();
        let chunks = compact_chunk_table(&mut symbols, &index.chunks);
        let scoped = PackageIndex {
            id: index.id,
            language: index.language,
            exports: &exports,
            diagnostics: &[],
            extensions: index.extensions,
            symbols,
            chunks,
        };
        let bytes = serde_json::to_vec(&compact::PackageIndex::new(&scoped))?;
        // Bound duplication: only publish views less than half the canonical index size.
        if bytes.len() * 2 < full_bytes {
            output.insert(
                key.clone(),
                write_fragment_bytes(directory, "packages", &bytes)?,
            );
        }
    }
    Ok(output)
}

/// Unrelated chunk edits should not invalidate a page index's content address.
pub(super) fn compact_chunk_table(
    symbols: &mut [SymbolIndex<'_>],
    canonical: &[String],
) -> Vec<String> {
    let mut ordinals = BTreeMap::new();
    let mut chunks = Vec::new();
    for symbol in symbols {
        symbol.chunk = *ordinals.entry(symbol.chunk).or_insert_with(|| {
            let ordinal = chunks.len();
            chunks.push(canonical[symbol.chunk].clone());
            ordinal
        });
    }
    chunks
}
