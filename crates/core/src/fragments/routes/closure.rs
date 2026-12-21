use super::PackageIndex;
use grain_model::{Symbol, SymbolId};
use serde_json::Value;
use std::{collections::HashSet, sync::OnceLock};

/// Traversals share immutable row numbers. Only declarations reached by a
/// published page need their structured documentation and extensions visited.
pub(super) struct DeclarationGraph<'a, 'b> {
    index: &'b PackageIndex<'a>,
    children: Vec<Vec<usize>>,
    references: Vec<OnceLock<Vec<usize>>>,
}

impl<'a, 'b> DeclarationGraph<'a, 'b> {
    pub(super) fn new(index: &'b PackageIndex<'a>) -> Self {
        let mut children = vec![Vec::new(); index.symbols.len()];
        for (row, symbol) in index.symbols.iter().enumerate() {
            if let Some(&parent) = symbol.parent.and_then(|id| index.numbers.get(id)) {
                children[parent].push(row);
            }
        }
        Self {
            index,
            children,
            references: (0..index.symbols.len()).map(|_| OnceLock::new()).collect(),
        }
    }

    pub(super) fn page_summaries(&self, mut pending: Vec<usize>) -> Vec<usize> {
        // A referenced summary needs its ancestors, but only a declaration
        // body pulls in children, inherited members and events.
        let mut bodies = vec![false; self.index.symbols.len()];
        let mut kept = vec![false; self.index.symbols.len()];
        let mut rows = Vec::new();
        let mut keep = |mut row: usize| {
            while !kept[row] {
                kept[row] = true;
                rows.push(row);
                let Some(&parent) = self.index.symbols[row]
                    .parent
                    .and_then(|id| self.index.numbers.get(id))
                else {
                    break;
                };
                row = parent;
            }
        };
        while let Some(row) = pending.pop() {
            if std::mem::replace(&mut bodies[row], true) {
                continue;
            }
            keep(row);
            let symbol = self.index.symbols[row].native;
            pending.extend_from_slice(&self.children[row]);
            pending.extend(
                symbol
                    .inherited_members
                    .iter()
                    .map(|m| &m.target)
                    .chain(symbol.events.iter().filter_map(|e| e.target.as_ref()))
                    .filter_map(|r| self.index.numbers.get(r.target.as_ref()?).copied()),
            );
            for &target in self.references[row].get_or_init(|| {
                let mut targets = HashSet::new();
                collect_symbol(symbol, &mut targets);
                targets
                    .iter()
                    .filter_map(|id| self.index.numbers.get(id).copied())
                    .collect()
            }) {
                keep(target);
            }
        }
        rows.sort_unstable();
        rows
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

// Follow the same target fields as the wire format without constructing a JSON
// tree for every declaration. Arbitrary attributes and extensions remain JSON.
fn collect_symbol(symbol: &Symbol, targets: &mut HashSet<SymbolId>) {
    for reference in symbol
        .signature
        .all_references()
        .chain(symbol.associated_references())
        .chain(symbol.relations.iter().map(|r| &r.target))
    {
        if let Some(id) = &reference.target {
            targets.insert(id.clone());
        }
    }
    collect_docs(&symbol.documentation, targets);
    collect_values(&symbol.extensions, targets);
}

fn collect_values(
    values: &std::collections::BTreeMap<String, Value>,
    targets: &mut HashSet<SymbolId>,
) {
    if let Some(Value::String(id)) = values.get("target") {
        targets.insert(SymbolId(id.clone()));
    }
    for value in values.values() {
        collect_targets(value, targets);
    }
}

fn collect_docs(docs: &grain_model::Documentation, targets: &mut HashSet<SymbolId>) {
    if let Some(authored) = &docs.authored {
        collect_docs(authored, targets);
    }
    for reference in docs
        .inherit
        .iter()
        .chain(docs.links.iter().map(|link| &link.reference))
    {
        if let Some(id) = &reference.target {
            targets.insert(id.clone());
        }
    }
    fn visit(node: &grain_model::DocNode, targets: &mut HashSet<SymbolId>) {
        if let Some(id) = node.reference.as_ref().and_then(|r| r.target.as_ref()) {
            targets.insert(id.clone());
        }
        collect_values(&node.attributes, targets);
        for child in &node.children {
            visit(child, targets);
        }
    }
    for node in &docs.content {
        visit(node, targets);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn typed_targets_match_serialized_symbols() {
        let mut model: grain_model::ApiModel = serde_json::from_str(include_str!(
            "../../../../../fixtures/generator-api/model.json"
        ))
        .unwrap();
        let package = &mut model.packages[0];
        package.symbols[0]
            .extensions
            .insert("sample".into(), json!([{"child":{"target":"example"}}]));
        package.symbols[0]
            .documentation
            .content
            .push(grain_model::DocNode {
                attributes: [("target".into(), json!("attr"))].into(),
                ..Default::default()
            });
        for symbol in &package.symbols {
            let mut expected = HashSet::new();
            collect_targets(&serde_json::to_value(symbol).unwrap(), &mut expected);
            let mut actual = HashSet::new();
            collect_symbol(symbol, &mut actual);
            assert_eq!(actual, expected);
        }
    }
}
