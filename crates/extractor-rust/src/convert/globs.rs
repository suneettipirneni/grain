use std::collections::{BTreeMap, BTreeSet};

use grain_model::{Export, Reference, SymbolId};
use serde_json::Value;

use super::Document;
use crate::render::tag;

impl Document<'_> {
    pub(super) fn merge_globs(
        &self,
        direct: &[Export],
        expanded: Vec<Export>,
        depth: usize,
    ) -> Vec<Export> {
        let mut visible = BTreeMap::<(&str, u8), BTreeSet<&Reference>>::new();
        let mut shadowed = BTreeSet::new();
        for export in direct.iter().filter(|entry| entry.path.len() == depth + 1) {
            let name = export.path[depth].as_str();
            for &namespace in self.namespaces(&export.target) {
                shadowed.insert((name, namespace));
            }
        }
        for export in expanded
            .iter()
            .filter(|entry| entry.path.len() == depth + 1)
        {
            let name = export.path[depth].as_str();
            for &namespace in self.namespaces(&export.target) {
                if !shadowed.contains(&(name, namespace)) {
                    visible
                        .entry((name, namespace))
                        .or_default()
                        .insert(&export.target);
                }
            }
        }
        let roots: BTreeSet<_> = visible
            .into_iter()
            .filter(|(_, references)| references.len() == 1)
            .flat_map(|((name, _), references)| {
                references
                    .into_iter()
                    .map(move |reference| (name, reference))
            })
            .collect();
        let mut keep_descendants = false;
        expanded
            .iter()
            .map(|export| {
                if export.glob && export.path.len() == depth {
                    return true;
                }
                if export.path.len() == depth + 1 {
                    keep_descendants =
                        roots.contains(&(export.path[depth].as_str(), &export.target));
                }
                keep_descendants
            })
            .collect::<Vec<_>>()
            .into_iter()
            .zip(expanded)
            .filter_map(|(keep, export)| keep.then_some(export))
            .collect()
    }

    fn namespaces(&self, reference: &Reference) -> &'static [u8] {
        match reference.kind.as_deref() {
            Some("struct") => match self.native_kind(reference.target.as_ref()) {
                Some("plain") => &[2],
                _ => &[1, 2],
            },
            Some(
                "enum" | "union" | "type-alias" | "trait" | "trait-alias" | "module"
                | "external-type",
            ) => &[2],
            Some("macro" | "procedural-macro") => &[4],
            _ => &[1],
        }
    }

    fn native_kind(&self, symbol: Option<&SymbolId>) -> Option<&str> {
        let (id, _) = self
            .entries
            .iter()
            .find(|(_, entry)| Some(&entry.id) == symbol)?;
        let value = self.index.get(id).unwrap_or(&Value::Null);
        Some(tag(&value["inner"]["struct"]["kind"]).0)
    }
}
