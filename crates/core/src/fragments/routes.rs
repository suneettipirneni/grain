//! Optional bounded page indexes. Declaration bodies stay in their existing chunks.
mod closure;

use std::{collections::BTreeMap, path::Path};

use anyhow::Result;

use rayon::prelude::*;

use self::closure::DeclarationGraph;
use super::{PackageIndex, SymbolIndex, compact, prefetch, write_fragment_bytes};

pub(super) fn write(
    index: &PackageIndex<'_>,
    prefix: &super::encoding::Prefix,
    hints: Option<&prefetch::Hints>,
    full_bytes: usize,
    directory: &Path,
) -> Result<BTreeMap<String, String>> {
    let mut output = BTreeMap::new();
    let Some(hints) = hints else {
        return Ok(output);
    };
    let graph = DeclarationGraph::new(index);
    let mut aliases = vec![Vec::new(); index.symbols.len()];
    let mut unresolved = Vec::new();
    let target = |i: usize| {
        index.exports[i]
            .target
            .target
            .as_ref()
            .and_then(|id| index.numbers.get(id))
            .copied()
    };
    for i in 0..index.exports.len() {
        match target(i) {
            Some(row) => aliases[row].push(i),
            None => unresolved.push(i),
        }
    }
    let write_page = |(key, rows): (&String, &Vec<usize>)| -> Result<_> {
        let mut roots = Vec::with_capacity(rows.len());
        for &row in rows {
            // Cross-package reexports and glob expansion use the canonical resolver.
            let Some(root) = target(row).filter(|_| !index.exports[row].glob) else {
                return Ok(None);
            };
            roots.push(root);
        }
        let symbol_rows = graph.page_summaries(roots);
        let mut export_rows = unresolved.clone();
        for &row in &symbol_rows {
            export_rows.extend_from_slice(&aliases[row]);
        }
        export_rows.sort_unstable();
        let exports = export_rows.into_iter().map(|i| (i, &index.exports[i]));
        let mut symbols: Vec<_> = symbol_rows
            .into_iter()
            .map(|i| index.symbols[i].clone())
            .collect();
        let chunks = compact_chunk_table(&mut symbols, &index.chunks);
        let scoped = PackageIndex {
            id: index.id,
            language: index.language,
            exports: &[],
            diagnostics: &[],
            extensions: index.extensions,
            numbers: PackageIndex::renumber(&symbols),
            symbols,
            chunks,
        };
        let bytes = compact::PackageIndex::select(&scoped, exports).encode(prefix)?;
        // Bound duplication: only publish views less than half the canonical index size.
        if bytes.len() * 2 < full_bytes {
            Ok(Some((
                key.clone(),
                write_fragment_bytes(directory, "packages", &bytes)?,
            )))
        } else {
            Ok(None)
        }
    };
    let rows = if hints.roots.len() >= 16 {
        hints
            .roots
            .par_iter()
            .map(write_page)
            .collect::<Result<Vec<_>>>()?
    } else {
        hints
            .roots
            .iter()
            .map(write_page)
            .collect::<Result<Vec<_>>>()?
    };
    output.extend(rows.into_iter().flatten());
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
