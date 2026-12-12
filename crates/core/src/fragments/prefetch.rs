use std::collections::{BTreeMap, BTreeSet, HashMap};

use grain_model::{Package, Release, SymbolId};
use serde::Serialize;

use super::PackageIndex;

const MAX_ROUTES: usize = 96;
const MAX_CHUNKS: usize = 4;

/// An index of bounded speculative reads. The normal package index still
/// determines which declarations and chunks are used to build a page.
#[derive(Serialize)]
pub(super) struct Hints {
    chunks: Vec<String>,
    pub(super) routes: BTreeMap<String, Vec<usize>>,
}

#[derive(Default)]
struct RouteChunks {
    own: BTreeSet<usize>,
    linked: BTreeSet<usize>,
}

pub(super) fn hints(package: &Package, index: &PackageIndex<'_>) -> Option<Hints> {
    if index.chunks.len() < 2 {
        return None;
    }
    let symbols: HashMap<_, _> = index
        .symbols
        .iter()
        .map(|symbol| (symbol.id, symbol))
        .collect();
    let mut members = HashMap::<&SymbolId, BTreeSet<usize>>::new();
    for symbol in &index.symbols {
        if let Some(parent) = symbol.parent {
            members.entry(parent).or_default().insert(symbol.chunk);
        }
    }
    let native: HashMap<_, _> = package
        .symbols
        .iter()
        .map(|symbol| (&symbol.id, symbol))
        .collect();
    let mut candidates = BTreeMap::<String, RouteChunks>::new();
    for export in index.exports {
        let Some(symbol) = export.target.target.as_ref().and_then(|id| symbols.get(id)) else {
            continue;
        };
        if export.glob
            || export.path.is_empty()
            || symbol.hidden
            || symbol.release < Release::Beta
            || export
                .release
                .is_some_and(|release| release < Release::Beta)
        {
            continue;
        }
        let declaration = native[symbol.id];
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
        let path: Vec<_> = export
            .path
            .iter()
            .map(|segment| segment.to_ascii_lowercase())
            .collect();
        let key = serde_json::to_string(&path).expect("string paths serialize to JSON");
        let route = candidates.entry(key).or_default();
        route.own.insert(symbol.chunk);
        route
            .own
            .extend(members.get(symbol.id).into_iter().flatten().copied());
        route.linked.extend(dependencies.filter_map(|reference| {
            let target = reference.target.as_ref().and_then(|id| symbols.get(id))?;
            Some(target.chunk)
        }));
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
    let mut candidates: Vec<_> = candidates
        .into_iter()
        .filter_map(|(path, route)| {
            let chunks: Vec<_> = route
                .own
                .iter()
                .chain(route.linked.difference(&route.own))
                .copied()
                .take(MAX_CHUNKS)
                .collect();
            if chunks.len() < 2 {
                return None;
            }
            let own_bytes = route.own.iter().map(|&chunk| sizes[chunk]).sum::<usize>();
            Some((path, chunks, own_bytes))
        })
        .collect();
    if candidates.is_empty() {
        return None;
    }
    // Prioritize large declaration families. Small aliases with several links
    // can otherwise take slots from pages that have to load substantial data.
    candidates.sort_by(|a, b| b.2.cmp(&a.2).then(a.0.cmp(&b.0)));
    let mut ordinals = BTreeMap::new();
    let mut chunks = Vec::new();
    let routes = candidates
        .into_iter()
        .take(MAX_ROUTES)
        .map(|(path, candidates, _)| {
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
    Some(Hints { chunks, routes })
}
