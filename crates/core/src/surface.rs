use std::collections::{BTreeSet, HashMap, HashSet};

use grain_model::{ApiModel, Documentation, Export, Reference, Release, Symbol, SymbolId};

pub(crate) struct Surface<'a> {
    pub(crate) symbols: HashMap<&'a SymbolId, &'a Symbol>,
}

impl<'a> Surface<'a> {
    pub(crate) fn new(model: &'a ApiModel) -> Self {
        Self {
            symbols: model
                .packages
                .iter()
                .flat_map(|package| package.symbols.iter().map(|symbol| (&symbol.id, symbol)))
                .collect(),
        }
    }

    pub(crate) fn preapproved(&self, mut current: Option<&'a Symbol>) -> bool {
        let mut seen = BTreeSet::new();
        while let Some(item) = current {
            if !seen.insert(&item.id) {
                return false;
            }
            if item.release == Release::Internal
                && matches!(
                    item.kind.as_str(),
                    "class" | "enum" | "interface" | "namespace"
                )
                && item
                    .documentation
                    .modifiers
                    .iter()
                    .any(|tag| tag == "preapproved")
            {
                return true;
            }
            current = item
                .parent
                .as_ref()
                .and_then(|id| self.symbols.get(id).copied());
        }
        false
    }

    pub(crate) fn exposed(&self, exported: &Export) -> Option<(Release, Option<&'a Symbol>)> {
        if exported.glob {
            return None;
        }
        let symbol = exported
            .target
            .target
            .as_ref()
            .and_then(|id| self.symbols.get(id).copied());
        let mut release = exported.release.unwrap_or_default();
        let mut current = symbol;
        // Most routes have at most one parent. Only allocate cycle tracking
        // for deeper chains, where a repeated ancestor still terminates the walk.
        let mut seen = BTreeSet::new();
        let mut depth = 0;
        while let Some(item) = current {
            depth += 1;
            if item.hidden || (depth > 2 && !seen.insert(&item.id)) {
                return None;
            }
            release = release.min(item.release);
            current = item
                .parent
                .as_ref()
                .and_then(|id| self.symbols.get(id).copied());
        }
        Some((release, symbol))
    }
}

struct RemovedSymbols(HashSet<SymbolId>);

impl RemovedSymbols {
    fn scrub_reference(&self, reference: &mut Reference) {
        if reference
            .target
            .as_ref()
            .is_some_and(|id| self.0.contains(id))
        {
            reference.target = None;
        }
    }

    fn scrub_docs(&self, documentation: &mut Documentation, minimum: Release) {
        if let Some(authored) = &mut documentation.authored {
            self.scrub_docs(authored, minimum);
        }
        if minimum != Release::Internal {
            crate::docs::publication::publish(documentation);
        }
        for link in &mut documentation.links {
            self.scrub_reference(&mut link.reference);
        }
        for block in &mut documentation.content {
            block.visit_references_mut(&mut |reference| self.scrub_reference(reference));
        }
        if let Some(reference) = &mut documentation.inherit {
            self.scrub_reference(reference);
        }
    }
}

pub fn trim(model: &ApiModel, minimum: Release, include_referenced: bool) -> ApiModel {
    trim_owned(model.clone(), minimum, include_referenced)
}

/// Consume a linked model when the untrimmed version is no longer needed.
pub fn trim_owned(mut model: ApiModel, minimum: Release, include_referenced: bool) -> ApiModel {
    let surface = Surface::new(&model);
    let mut retained = HashSet::with_capacity(surface.symbols.len());
    let mut export_masks = Vec::with_capacity(model.packages.len());
    for package in &model.packages {
        let mask = package
            .exports
            .iter()
            .map(|export| {
                let keep = surface
                    .exposed(export)
                    .is_some_and(|(release, _)| release >= minimum);
                if keep {
                    retained.extend(export.target.target.iter());
                }
                keep
            })
            .collect::<Vec<_>>();
        export_masks.push(mask);
        if let Some(entry) = package.symbols.iter().find(|symbol| symbol.path.is_empty()) {
            retained.insert(&entry.id);
        }
    }

    if include_referenced {
        let mut remaining: Vec<_> = retained.iter().copied().collect();
        while let Some(id) = remaining.pop() {
            if let Some(symbol) = surface.symbols.get(id) {
                let references = symbol
                    .signature
                    .all_references()
                    .chain(symbol.associated_references())
                    .chain(symbol.relations.iter().map(|relation| &relation.target));
                for target in references.filter_map(|reference| reference.target.as_ref()) {
                    if surface
                        .symbols
                        .get(target)
                        .is_some_and(|symbol| !symbol.hidden && symbol.release >= minimum)
                        && retained.insert(target)
                    {
                        remaining.push(target);
                    }
                }
            }
        }
    }

    retain_bindings(&surface, &mut retained);
    let removed = RemovedSymbols(
        surface
            .symbols
            .into_keys()
            .filter(|id| !retained.contains(*id))
            .cloned()
            .collect(),
    );
    // Only copy each retained ID once, when the model must become mutable.
    let retained: HashSet<_> = retained.into_iter().cloned().collect();
    for (package, mask) in model.packages.iter_mut().zip(export_masks) {
        let mut mask = mask.into_iter();
        package
            .exports
            .retain(|_| mask.next().expect("one flag per export"));
        package
            .symbols
            .retain(|symbol| retained.contains(&symbol.id));
        for symbol in &mut package.symbols {
            clear_if_removed(&mut symbol.parent, &retained);
            for reference in &mut symbol.signature.references {
                removed.scrub_reference(reference);
            }
            for reference in symbol.signature.contextual_references_mut() {
                removed.scrub_reference(reference);
            }
            for relation in &mut symbol.relations {
                removed.scrub_reference(&mut relation.target);
            }
            for reference in symbol.associated_references_mut() {
                removed.scrub_reference(reference);
            }
            removed.scrub_docs(&mut symbol.documentation, minimum);
        }
        for exported in &mut package.exports {
            exported.generated = false;
            if let Some(docs) = &mut exported.documentation {
                removed.scrub_docs(docs, minimum);
            }
        }
        package.diagnostics.retain(|diagnostic| {
            diagnostic
                .symbol
                .as_ref()
                .is_none_or(|id| retained.contains(id))
        });
    }
    model
}

fn retain_bindings<'a>(surface: &Surface<'a>, retained: &mut HashSet<&'a SymbolId>) {
    let mut pending: Vec<_> = retained.iter().copied().collect();
    while let Some(id) = pending.pop() {
        let Some(symbol) = surface.symbols.get(id) else {
            continue;
        };
        let expressions = symbol
            .signature
            .types()
            .flat_map(|expression| &expression.references)
            .filter_map(|link| link.reference.target.as_ref());
        let bindings = symbol
            .signature
            .generics
            .iter()
            .filter_map(|parameter| parameter.binding.as_ref());
        for target in expressions.chain(bindings) {
            if surface
                .symbols
                .get(target)
                .is_some_and(|symbol| crate::is_generic_binding(&symbol.kind))
                && retained.insert(target)
            {
                pending.push(target);
            }
        }
    }
}

fn clear_if_removed(target: &mut Option<SymbolId>, retained: &HashSet<SymbolId>) {
    if target.as_ref().is_some_and(|id| !retained.contains(id)) {
        *target = None;
    }
}
