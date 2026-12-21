use anyhow::{Result, ensure};
use grain_model::{ApiModel, Export, PackageId};

use super::{index::Index, wildcard};

pub(super) fn resolve(model: &mut ApiModel, index: &mut Index<'_>) -> Result<()> {
    // Named entry points are only queried by references that specify one.
    // Still mark every target as exported for release and visibility checks.
    let named = model
        .packages
        .iter()
        .any(|p| p.exports.iter().any(|e| e.entry_point.is_some()))
        && model.packages.iter().any(|package| {
            package.exports.iter().any(|e| {
                e.glob
                    || e.target.entry_point.is_some()
                    || e.documentation.as_ref().is_some_and(named_docs)
            }) || package.symbols.iter().any(|s| {
                s.signature
                    .all_references()
                    .chain(s.associated_references())
                    .chain(s.relations.iter().map(|r| &r.target))
                    .any(|r| r.entry_point.is_some())
                    || named_docs(&s.documentation)
            })
        });
    let mut pending = 0;
    let mut wildcards = false;
    for package in &mut model.packages {
        // When loading just one package without a graph, its materialized
        // wildcard routes can still be useful to a downstream consumer.
        let mut rebuild = false;
        for export in &mut package.exports {
            if let Some(entry) = &mut export.entry_point {
                entry.conditions.sort_unstable();
                entry.conditions.dedup();
                if entry.path == "." && entry.conditions.is_empty() {
                    export.entry_point = None;
                }
            }
            if export.generated {
                continue;
            }
            let previous = if export.glob {
                export.target.target.clone()
            } else {
                None
            };
            index.refresh(&package.id, &mut export.target);
            if export.glob {
                rebuild |= previous != export.target.target
                    || previous
                        .as_ref()
                        .is_some_and(|id| index.entries.contains_key(id));
            }
        }
        if rebuild {
            package.exports.retain(|export| !export.generated);
        }
        for export in &package.exports {
            if !export.glob
                && let Some(target) = &export.target.target
            {
                if let Some(entry) = index.entries.get_mut(target) {
                    entry.exported = true;
                } else {
                    ensure!(
                        export.target.package.is_some(),
                        "export target {} does not exist",
                        target.0
                    );
                }
                if named || export.entry_point.is_none() {
                    register(index, &package.id, export);
                }
            }
            pending += usize::from(export.glob || export.target.target.is_none());
            wildcards |= export.glob;
        }
    }

    // A pass can resolve a named route introduced by a previous wildcard, or
    // copy one wildcard hop. A path that revisits a wildcard cannot contribute
    // a new declaration, so don't enumerate ever-deepening names around cycles.
    let mut history = wildcard::History::default();
    for _ in 0..pending {
        let mut changed = wildcards && wildcard::expand(model, index, &mut history);
        for package in &mut model.packages {
            for export in &mut package.exports {
                if !export.glob
                    && export.target.target.is_none()
                    && index
                        .resolve(&package.id, &[], &mut export.target, true)
                        .is_ok()
                {
                    register(index, &package.id, export);
                    changed = true;
                }
            }
        }
        if !changed {
            break;
        }
    }
    Ok(())
}

pub(super) fn register(index: &mut Index<'_>, origin: &PackageId, export: &Export) {
    if let Some(target) = &export.target.target {
        if let Some(entry) = index.entries.get_mut(target) {
            entry.exported = true;
        }
        index
            .routes(origin, &export.path)
            .exports
            .push((export.entry_point.clone(), target.clone()));
    }
}
fn named_docs(docs: &grain_model::Documentation) -> bool {
    fn named_block(n: &grain_model::DocNode) -> bool {
        n.reference
            .as_ref()
            .is_some_and(|r| r.entry_point.is_some())
            || n.children.iter().any(named_block)
    }
    docs.inherit
        .iter()
        .chain(docs.links.iter().map(|l| &l.reference))
        .any(|r| r.entry_point.is_some())
        || docs.authored.as_deref().is_some_and(named_docs)
        || docs.content.iter().any(named_block)
}
