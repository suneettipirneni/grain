use std::collections::{BTreeMap, BTreeSet, HashMap};

use grain_model::{Export, Release};
use rayon::prelude::*;
use serde::Serialize;

use super::PackageIndex;

const MAX_ROUTES: usize = 96;
const MAX_CHUNKS: usize = 4;

/// An index of bounded speculative reads. The normal package index still
/// determines which declarations and chunks are used to build a page.
#[derive(Serialize)]
pub(super) struct Hints {
    #[serde(skip)]
    pub(super) roots: BTreeMap<String, Vec<usize>>,
    chunks: Vec<String>,
    pub(super) routes: BTreeMap<String, Vec<usize>>,
}

pub(super) type Groups = HashMap<String, Vec<usize>>;

pub(super) fn group(exports: &[Export]) -> Groups {
    let mut groups = Groups::new();
    for (row, export) in exports.iter().enumerate() {
        if !export.path.is_empty() {
            // JSON escapes contain no uppercase ASCII. Keep every alias so
            // unresolved exports still veto a scoped page.
            let mut key = serde_json::to_string(&export.path).expect("paths serialize");
            key.make_ascii_lowercase();
            groups.entry(key).or_default().push(row);
        }
    }
    groups
}

pub(super) fn hints(index: &PackageIndex<'_>, groups: Groups) -> Option<Hints> {
    if index.chunks.len() < 2 {
        return None;
    }
    let mut members = vec![BTreeSet::new(); index.symbols.len()];
    for symbol in &index.symbols {
        if let Some(&parent) = symbol.parent.and_then(|id| index.numbers.get(id)) {
            members[parent].insert(symbol.chunk);
        }
    }
    let sizes: Vec<usize> = index
        .chunks
        .iter()
        .map(|path| {
            path.rsplit_once('-')
                .and_then(|(_, suffix)| suffix.strip_suffix(".json"))
                .and_then(|size| size.parse().ok())
                .unwrap_or_default()
        })
        .collect();

    let candidate = |(path, rows): (String, Vec<usize>)| {
        let mut own = BTreeSet::new();
        let mut linked = BTreeSet::new();
        for &row in &rows {
            let export = &index.exports[row];
            let Some(&position) = export
                .target
                .target
                .as_ref()
                .and_then(|id| index.numbers.get(id))
            else {
                continue;
            };
            let symbol = &index.symbols[position];
            if export.glob
                || symbol.hidden
                || symbol.release < Release::Beta
                || export
                    .release
                    .is_some_and(|release| release < Release::Beta)
            {
                continue;
            }
            let declaration = symbol.native;
            let dependencies = declaration
                .inherited_members
                .iter()
                .map(|member| &member.target)
                .chain(
                    declaration
                        .events
                        .iter()
                        .filter_map(|event| event.target.as_ref()),
                );
            own.insert(symbol.chunk);
            own.extend(members[position].iter().copied());
            linked.extend(dependencies.filter_map(|reference| {
                let target = reference.target.as_ref().and_then(|id| index.symbol(id))?;
                Some(target.chunk)
            }));
        }
        let chunks: Vec<_> = own
            .iter()
            .chain(linked.difference(&own))
            .copied()
            .take(MAX_CHUNKS)
            .collect();
        if chunks.len() < 2 {
            return None;
        }
        let own_bytes = own.iter().map(|&chunk| sizes[chunk]).sum::<usize>();
        Some((path, chunks, own_bytes, rows))
    };
    let mut candidates: Vec<_> = if groups.len() >= 4096 {
        groups.into_par_iter().filter_map(candidate).collect()
    } else {
        groups.into_iter().filter_map(candidate).collect()
    };
    if candidates.is_empty() {
        return None;
    }
    // Prioritize large declaration families. Small aliases with several links
    // can otherwise take slots from pages that have to load substantial data.
    candidates.sort_by(|a, b| b.2.cmp(&a.2).then(a.0.cmp(&b.0)));
    let mut ordinals = BTreeMap::new();
    let mut chunks = Vec::new();
    let mut roots = BTreeMap::new();
    let routes = candidates
        .into_iter()
        .take(MAX_ROUTES)
        .map(|(path, candidates, _, rows)| {
            roots.insert(path.clone(), rows);
            let ordinals = candidates
                .into_iter()
                .map(|chunk| {
                    *ordinals.entry(chunk).or_insert_with(|| {
                        let ordinal = chunks.len();
                        chunks.push(index.chunks[chunk].clone());
                        ordinal
                    })
                })
                .collect();
            (path, ordinals)
        })
        .collect();
    Some(Hints {
        chunks,
        routes,
        roots,
    })
}
