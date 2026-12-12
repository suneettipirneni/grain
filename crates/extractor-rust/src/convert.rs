mod exports;
mod globs;
mod implementations;
mod items;
mod references;
mod signature_types;

use std::collections::BTreeMap;

use anyhow::{Context, Result, ensure};
use grain_model::{
    DependencyGraph, Deprecation, Diagnostic, Package, PackageId, Relation, Severity, Symbol,
    SymbolId,
};
use serde_json::Value;

use crate::render::{signature, tag, text};

use items::{children, hidden, is_blanket, normalized_kind, own_release, source, visibility};

pub const RUSTDOC_FORMAT: u64 = 61;

struct Document<'a> {
    index: &'a Value,
    data: &'a Value,
    package: PackageId,
    dependencies: &'a DependencyGraph,
    entries: BTreeMap<String, Entry>,
    diagnostics: Vec<Diagnostic>,
}

struct Entry {
    id: SymbolId,
    name: String,
    kind: String,
    binding_scope: String,
    path: Vec<String>,
    parent: Option<String>,
}

pub fn convert(
    data: &Value,
    package: PackageId,
    dependencies: &DependencyGraph,
) -> Result<Package> {
    let version = data["format_version"]
        .as_u64()
        .context("missing rustdoc format_version")?;
    ensure!(
        version == RUSTDOC_FORMAT,
        "unsupported rustdoc format {version}; Grain supports format {RUSTDOC_FORMAT} (nightly-2026-08-21)"
    );
    let index = &data["index"];
    ensure!(index.is_object(), "missing rustdoc index");
    let root = data["root"]
        .as_u64()
        .context("missing rustdoc root")?
        .to_string();
    ensure!(
        index[&root]["inner"]["module"]["is_crate"] == true,
        "rustdoc root is not a crate"
    );
    let mut doc = Document {
        index,
        data,
        package,
        dependencies,
        entries: BTreeMap::new(),
        diagnostics: Vec::new(),
    };
    doc.collect(&root, None, &[]);
    doc.collect_trait_impls(&root);
    // Distinct impls can render the same path. Give their items and generic
    // bindings matching disambiguators before resolving exports or references.
    let mut counts = BTreeMap::new();
    for entry in doc.entries.values_mut() {
        let count = counts.entry(entry.id.clone()).or_insert(0usize);
        *count += 1;
        if *count > 1 {
            entry.id = doc
                .package
                .symbol_id(&entry.path, &entry.kind, Some(&count.to_string()));
            entry.binding_scope = format!("{}-{count}", entry.kind);
        }
    }
    let exports = doc.public_exports(&root);
    let mut symbols = Vec::with_capacity(doc.entries.len());
    for id in doc.entries.keys().cloned().collect::<Vec<_>>() {
        let symbol = doc.symbol(&id);
        symbols.extend(doc.generic_symbols(&symbol));
        symbols.push(symbol);
    }
    implementations::index(&mut symbols, &exports);
    symbols.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(Package {
        id: doc.package,
        language: "rust".to_owned(),
        symbols,
        exports,
        diagnostics: doc.diagnostics,
        extensions: BTreeMap::new(),
    })
}

impl Document<'_> {
    fn collect(&mut self, id: &str, parent: Option<&str>, ancestor: &[String]) {
        if self.entries.contains_key(id) {
            return;
        }
        let item = &self.index[id];
        let (native_kind, value) = tag(&item["inner"]);
        if native_kind.is_empty() || native_kind == "use" {
            return;
        }
        let parent_kind = parent.map(|id| tag(&self.index[id]["inner"]).0);
        let kind = normalized_kind(native_kind, parent_kind);
        let name = if native_kind == "impl" {
            signature(native_kind, "", value, self.index).text
        } else {
            text(&item["name"]).to_owned()
        };
        let mut path = ancestor.to_vec();
        if parent.is_some() {
            path.push(name.clone());
        }
        let entry = Entry {
            id: self.package.symbol_id(&path, kind, None),
            name,
            kind: kind.to_owned(),
            binding_scope: kind.to_owned(),
            path: path.clone(),
            parent: parent.map(str::to_owned),
        };
        self.entries.insert(id.to_owned(), entry);
        for child in children(native_kind, value) {
            self.collect(&child, Some(id), &path);
        }
    }

    fn symbol(&mut self, id: &str) -> Symbol {
        let entry = &self.entries[id];
        let item = &self.index[id];
        let (kind, value) = tag(&item["inner"]);
        let shortcuts = item["links"]
            .as_object()
            .into_iter()
            .flat_map(|links| links.keys().map(String::as_str))
            .collect::<Vec<_>>();
        let mut docs = grain_core::parse_docs_for_language(text(&item["docs"]), "rust", &shortcuts);
        self.native_links(item, &mut docs.documentation);
        let source = source(&item["span"]);
        if docs.releases.len() > 1 {
            self.diagnostics.push(Diagnostic {
                code: "grain-rust-extra-release-tag".to_owned(),
                severity: Severity::Warning,
                message: format!("{} has multiple release tags", entry.name),
                symbol: Some(entry.id.clone()),
                source: source.clone(),
            });
        }
        let release = docs.releases.first().copied().unwrap_or_default();
        let mut signature = signature(kind, &entry.name, value, self.index);
        signature.references = self.signature_references(kind, value, id);
        self.signature_types(id, kind, value, &mut signature);
        let mut relations = Vec::new();
        if kind == "impl" {
            if let Some(target) = value["trait"]["id"]
                .as_u64()
                .and_then(|id| self.reference(&id.to_string()))
            {
                relations.push(Relation {
                    kind: "implements".to_owned(),
                    target,
                });
            }
            if let Some(target) = value["for"]["resolved_path"]["id"]
                .as_u64()
                .and_then(|id| self.reference(&id.to_string()))
            {
                relations.push(Relation {
                    kind: "implementation-of".to_owned(),
                    target,
                });
            }
        }
        let deprecation = if item["deprecation"].is_object() {
            Some(Deprecation {
                since: item["deprecation"]["since"].as_str().map(str::to_owned),
                note: item["deprecation"]["note"].as_str().map(str::to_owned),
            })
        } else {
            docs.deprecated.map(|note| Deprecation {
                since: None,
                note: Some(note),
            })
        };
        let mut extensions = BTreeMap::new();
        let mut native = serde_json::Map::new();
        if let Some(attributes) = item["attrs"]
            .as_array()
            .filter(|attributes| !attributes.is_empty())
        {
            native.insert("attributes".to_owned(), attributes.clone().into());
        }
        for key in ["stability", "const_stability"] {
            if let Some(value) = item.get(key).filter(|value| !value.is_null()) {
                native.insert(key.to_owned(), value.clone());
            }
        }
        for key in [
            "is_dyn_compatible",
            "is_synthetic",
            "is_negative",
            "has_body",
            "has_stripped_fields",
            "has_stripped_variants",
        ] {
            if let Some(flag) = value.get(key) {
                native.insert(key.to_owned(), flag.clone());
            }
        }
        if kind == "impl" {
            for (key, path) in [
                ("trait_arguments", &value["trait"]),
                ("receiver_arguments", &value["for"]["resolved_path"]),
            ] {
                let arguments = self.impl_arguments(id, path);
                if !arguments.is_empty() {
                    native.insert(key.to_owned(), arguments.into());
                }
            }
        }
        if kind == "impl" && (is_blanket(value) || value["for"]["generic"].is_string()) {
            native.insert("is_blanket".to_owned(), true.into());
        }
        if let Some(methods) = value["provided_trait_methods"].as_array()
            && !methods.is_empty()
        {
            native.insert("provided_trait_methods".to_owned(), methods.clone().into());
        }
        if !native.is_empty() {
            extensions.insert("rust".to_owned(), native.into());
        }
        Symbol {
            inherited_members: Vec::new(),
            events: Vec::new(),
            id: entry.id.clone(),
            name: entry.name.clone(),
            kind: entry.kind.clone(),
            path: entry.path.clone(),
            parent: entry.parent.as_ref().map(|id| self.entries[id].id.clone()),
            visibility: visibility(item),
            release,
            hidden: hidden(item),
            overload: None,
            signature,
            documentation: docs.documentation,
            deprecation,
            source,
            relations,
            extensions,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use grain_model::Ecosystem;
    use serde_json::json;

    #[test]
    fn duplicate_rendered_paths_keep_separate_generic_owners() {
        let function = json!({"name":"custom","visibility":"public","inner":{"function":{"generics":{"params":[{"name":"T","kind":{"type":{"is_synthetic":false}}}]},"sig":{"inputs":[]}}}});
        let doc = json!({"format_version":RUSTDOC_FORMAT,"root":0,"index":{
            "0":{"name":"sample","inner":{"module":{"is_crate":true,"items":[1,2]}}},
            "1":function, "2":function
        }});
        let package = convert(
            &doc,
            PackageId::new(Ecosystem::Cargo, "sample", "1.0.0"),
            &Default::default(),
        )
        .unwrap();
        let ids = package
            .symbols
            .iter()
            .map(|s| &s.id)
            .collect::<std::collections::BTreeSet<_>>();
        assert_eq!(package.symbols.len(), 5);
        assert_eq!(ids.len(), package.symbols.len());
        for owner in package.symbols.iter().filter(|s| s.name == "custom") {
            assert!(
                package
                    .symbols
                    .iter()
                    .any(|s| s.parent.as_ref() == Some(&owner.id)
                        && Some(&s.id) == owner.signature.generics[0].binding.as_ref())
            );
        }
    }
}
