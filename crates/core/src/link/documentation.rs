use std::collections::{BTreeMap, BTreeSet};

use grain_model::{ApiModel, Diagnostic, Documentation, PackageId, Reference, SymbolId};

use super::{
    LinkOptions, Subject,
    index::{Failure, Index},
    reference_name,
};

pub(super) fn resolve_doc(
    index: &Index<'_>,
    package: &PackageId,
    language: &str,
    path: &[String],
    docs: &mut Documentation,
    subject: Option<&Subject<'_>>,
    diagnostics: &mut Vec<Diagnostic>,
) {
    if let Some(authored) = &docs.authored {
        let mut inherit = authored.inherit.clone();
        if let Some(reference) = &mut inherit {
            index.refresh(package, reference);
        }
        if inherit
            .and_then(|reference| reference.target)
            .is_some_and(|id| !index.entries.contains_key(&id))
        {
            return;
        }
        docs.restore_authored();
    }
    for link in &mut docs.links {
        index.refresh(package, &mut link.reference);
        let result = if link.reference.url.is_none() || link.reference.package.is_some() {
            index.resolve(package, path, &mut link.reference, true)
        } else {
            Ok(())
        };
        index.apply_symbol_link(package, language, &mut link.reference);
        if let Err(error) = result
            && link.reference.url.is_none()
            && link.reference.link_url.is_none()
            && let Some(subject) = subject.filter(|_| !link.private)
        {
            subject.emit(
                diagnostics,
                "unresolved-link",
                format!(
                    "{}: {}",
                    reference_name(&link.reference),
                    error.description()
                ),
            );
        }
    }
    for block in &mut docs.content {
        block.visit_references_mut(&mut |reference| {
            index.refresh(package, reference);
            if reference.url.is_none() || reference.package.is_some() {
                let _ = index.resolve(package, path, reference, true);
            }
            index.apply_symbol_link(package, language, reference);
        });
    }
    if let Some(reference) = &mut docs.inherit {
        index.refresh(package, reference);
    }
    if let Some(reference) = &mut docs.inherit
        && let Err(error) = if reference == &Reference::default() {
            Err(Failure::MissingSymbol)
        } else {
            index.resolve(package, path, reference, true)
        }
        && let Some(subject) = subject
    {
        let code = if reference == &Reference::default() {
            "unresolved-inherit-doc-base"
        } else {
            "unresolved-inherit-doc"
        };
        subject.emit(
            diagnostics,
            code,
            format!("{}: {}", reference_name(reference), error.description()),
        );
    }
}

pub(super) fn apply_inheritance(model: &mut ApiModel, options: &LinkOptions) {
    if !model.packages.iter().flat_map(|p| &p.symbols).any(|s| {
        let docs = &s.documentation;
        docs.authored.is_none() && docs.inherit.as_ref().is_some_and(|r| r.target.is_some())
    }) {
        return;
    }
    let by_symbol: BTreeMap<_, _> = model
        .packages
        .iter()
        .flat_map(|package| {
            package
                .symbols
                .iter()
                .map(|symbol| (&symbol.id, &symbol.documentation))
        })
        .collect();
    let mut updates = BTreeMap::new();
    let mut cached = BTreeMap::<&SymbolId, Option<&SymbolId>>::new();
    for (&id, docs) in &by_symbol {
        if docs.authored.is_some()
            || docs
                .inherit
                .as_ref()
                .is_none_or(|reference| reference.target.is_none())
        {
            continue;
        }
        let mut visited = BTreeSet::new();
        let mut current = id;
        let target = loop {
            if let Some(target) = cached.get(current) {
                break *target;
            }
            if !visited.insert(current) {
                break None;
            }
            let Some(next) = by_symbol
                .get(current)
                .filter(|docs| docs.authored.is_none())
                .and_then(|docs| docs.inherit.as_ref())
                .and_then(|reference| reference.target.as_ref())
            else {
                break Some(current);
            };
            current = next;
        };
        for origin in visited {
            cached.insert(origin, target);
        }
        updates.insert(
            id.clone(),
            target.map(|target| by_symbol.get(target).copied().cloned()),
        );
    }
    for package in &mut model.packages {
        for symbol in &mut package.symbols {
            match updates.remove(&symbol.id) {
                Some(Some(Some(mut inherited))) => {
                    let authored = std::mem::take(&mut symbol.documentation);
                    inherited.inherit.clone_from(&authored.inherit);
                    inherited.modifiers.clone_from(&authored.modifiers);
                    inherited.authored = Some(Box::new(authored));
                    symbol.documentation = inherited;
                }
                Some(None) => {
                    let subject = Subject {
                        id: &symbol.id,
                        source: symbol.source.as_ref(),
                        options,
                    };
                    subject.emit(
                        &mut package.diagnostics,
                        "cyclic-inherit-doc",
                        format!(
                            "{} participates in or points to an inheritance cycle",
                            symbol.name
                        ),
                    );
                }
                _ => {}
            }
        }
    }
}
