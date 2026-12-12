use std::collections::{BTreeMap, BTreeSet};

use grain_model::{Export, Symbol};

use super::{Document, hidden};
use crate::render::array;
use serde_json::json;

impl Document<'_> {
    // rustdoc lists impls for primitives, foreign types and generic T on
    // the trait only. Prefer the type's canonical path when it has one.
    pub(super) fn collect_trait_impls(&mut self, root: &str) {
        let traits: Vec<_> = self
            .entries
            .iter()
            .filter(|(_, entry)| entry.kind == "trait")
            .map(|(id, entry)| (id.clone(), entry.path.clone()))
            .collect();
        let index = self.index;
        for (id, path) in traits {
            for implementation in array(&index[&id]["inner"]["trait"]["implementations"]) {
                let Some(key) = implementation.as_u64().map(|key| key.to_string()) else {
                    continue;
                };
                let item = &index[&key];
                let body = &item["inner"]["impl"];
                if item["crate_id"] != index[root]["crate_id"]
                    || hidden(item)
                    || body["trait"]["id"]
                        .as_u64()
                        .is_none_or(|target| target.to_string() != id)
                    || self.entries.contains_key(&key)
                {
                    continue;
                }
                self.collect(&key, Some(&id), &path);
            }
        }
    }
}

// Store reverse links once during extraction so the site only needs the
// current symbol and the package summary index, even for large crates.
pub(super) fn index(symbols: &mut [Symbol], exports: &[Export]) {
    let mut implementations: BTreeMap<_, Vec<_>> = BTreeMap::new();
    let mut seen = BTreeSet::new();
    let by_id: BTreeMap<_, _> = symbols
        .iter()
        .filter(|symbol| symbol.kind == "implementation")
        .map(|symbol| (&symbol.id, symbol))
        .collect();
    for export in exports {
        let Some(id) = export.target.target.as_ref() else {
            continue;
        };
        let Some(symbol) = by_id.get(id) else {
            continue;
        };
        if !seen.insert(id) {
            continue;
        }
        let native = symbol.extensions.get("rust");
        let kind = if native.is_some_and(|v| v["is_synthetic"] == true) {
            "auto"
        } else if native.is_some_and(|v| v["is_blanket"] == true) {
            "blanket"
        } else {
            "direct"
        };
        for relation in &symbol.relations {
            let Some(owner) = &relation.target.target else {
                continue;
            };
            let opposite = if relation.kind == "implements" {
                "implementation-of"
            } else {
                "implements"
            };
            let Some(edge) = symbol
                .signature
                .heritage
                .iter()
                .find(|edge| edge.kind == opposite)
            else {
                continue;
            };
            let negative = native.is_some_and(|v| v["is_negative"] == true);
            let label = if negative {
                format!("!{}", edge.r#type.text)
            } else {
                edge.r#type.text.clone()
            };
            implementations
                .entry(owner.clone())
                .or_default()
                .push(json!({
                    "target":id, "kind":kind, "label":label
                }));
        }
    }
    for symbol in symbols {
        if let Some(links) = implementations.remove(&symbol.id) {
            let native = symbol
                .extensions
                .entry("rust".to_owned())
                .or_insert_with(|| json!({}));
            native["implementations"] = links.into();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::json;
    use crate::convert::{RUSTDOC_FORMAT, convert};
    use grain_model::{Ecosystem, PackageId};

    #[test]
    fn lists_public_local_implementations_once_on_both_sides() {
        let doc = json!({"format_version":RUSTDOC_FORMAT,"root":0,"index":{
            "0":{"name":"test","visibility":"public","crate_id":0,"inner":{"module":{"is_crate":true,"items":[1,2]}}},
            "1":{"name":"Print","visibility":"public","inner":{"trait":{"implementations":[3,4,5,6]}}},
            "2":{"name":"Widget","visibility":"public","inner":{"struct":{"impls":[3]}}},
            "3":{"crate_id":0,"inner":{"impl":{"trait":{"id":1,"path":"Print"},"for":{"resolved_path":{"id":2,"path":"Widget"}}}}},
            "4":{"crate_id":0,"inner":{"impl":{"trait":{"id":1,"path":"Print"},"for":{"primitive":"bool"}}}},
            "5":{"crate_id":7,"inner":{"impl":{"trait":{"id":1,"path":"Print"},"for":{"primitive":"i64"}}}},
            "6":{"crate_id":0,"attrs":["#[doc(hidden)]"],"inner":{"impl":{"trait":{"id":1,"path":"Print"},"for":{"primitive":"i8"}}}}
        }});
        let package = convert(
            &doc,
            PackageId::new(Ecosystem::Cargo, "test", "1.0.0"),
            &Default::default(),
        )
        .unwrap();
        let links = |name: &str| {
            package
                .symbols
                .iter()
                .find(|symbol| symbol.name == name)
                .unwrap()
                .extensions["rust"]["implementations"]
                .as_array()
                .unwrap()
        };
        assert_eq!(links("Print").len(), 2);
        assert!(links("Print").iter().any(|link| link["label"] == "bool"));
        assert_eq!(links("Widget").len(), 1);
        assert_eq!(links("Widget")[0]["label"], "Print");
        for link in links("Print") {
            assert!(
                package
                    .exports
                    .iter()
                    .any(|e| json!(e.target.target) == link["target"])
            );
        }
    }
}
