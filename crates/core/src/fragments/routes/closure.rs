use std::collections::{HashMap, HashSet};

use anyhow::Result;
use grain_model::{Package, Symbol, SymbolId};
use serde_json::Value;

/// Build once per package, then reuse across all page indexes.
pub(super) struct DeclarationGraph<'a> {
    symbols: HashMap<&'a SymbolId, &'a Symbol>,
    children: HashMap<&'a SymbolId, Vec<&'a SymbolId>>,
    references: HashMap<&'a SymbolId, HashSet<SymbolId>>,
}

impl<'a> DeclarationGraph<'a> {
    pub(super) fn new(package: &'a Package) -> Result<Self> {
        let symbols = package
            .symbols
            .iter()
            .map(|symbol| (&symbol.id, symbol))
            .collect();
        let mut children = HashMap::<_, Vec<_>>::new();
        let mut references = HashMap::new();
        for symbol in &package.symbols {
            if let Some(parent) = &symbol.parent {
                children.entry(parent).or_default().push(&symbol.id);
            }
            // Structured docs and downstream extension payloads may also contain links.
            let mut targets = HashSet::new();
            collect_targets(&serde_json::to_value(symbol)?, &mut targets);
            references.insert(&symbol.id, targets);
        }
        Ok(Self {
            symbols,
            children,
            references,
        })
    }

    pub(super) fn contains(&self, id: &SymbolId) -> bool {
        self.symbols.contains_key(id)
    }

    pub(super) fn page_summaries(&self, roots: Vec<&'a SymbolId>) -> HashSet<SymbolId> {
        let bodies = self.declaration_bodies(roots);
        let mut kept: HashSet<_> = bodies.iter().map(|id| (*id).clone()).collect();
        for id in &bodies {
            kept.extend(self.references[id].iter().cloned());
        }
        // Ancestors give referenced members their declaration page and anchor.
        let mut pending: Vec<_> = kept.iter().cloned().collect();
        while let Some(id) = pending.pop() {
            if let Some(parent) = self
                .symbols
                .get(&id)
                .and_then(|symbol| symbol.parent.as_ref())
                && kept.insert(parent.clone())
            {
                pending.push(parent.clone());
            }
        }
        kept
    }

    fn declaration_bodies(&self, mut pending: Vec<&'a SymbolId>) -> HashSet<&'a SymbolId> {
        let mut bodies = HashSet::new();
        while let Some(id) = pending.pop() {
            let Some(symbol) = self.symbols.get(id) else {
                continue;
            };
            if !bodies.insert(id) {
                continue;
            }
            pending.extend(self.children.get(id).into_iter().flatten().copied());
            pending.extend(
                symbol
                    .inherited_members
                    .iter()
                    .filter_map(|member| member.target.target.as_ref()),
            );
            pending.extend(
                symbol
                    .events
                    .iter()
                    .filter_map(|event| event.target.as_ref()?.target.as_ref()),
            );
        }
        bodies
    }
}

fn collect_targets(value: &Value, targets: &mut HashSet<SymbolId>) {
    match value {
        Value::Object(object) => {
            if let Some(Value::String(id)) = object.get("target") {
                targets.insert(SymbolId(id.clone()));
            }
            for value in object.values() {
                collect_targets(value, targets);
            }
        }
        Value::Array(values) => {
            for value in values {
                collect_targets(value, targets);
            }
        }
        _ => {}
    }
}
