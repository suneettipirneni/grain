use std::collections::BTreeSet;

use grain_model::{DocLink, Documentation, Ecosystem, PackageSelector, Reference};
use serde_json::Value;

use super::{Document, children, normalized_kind};
use crate::render::{array, tag, text};

impl Document<'_> {
    pub(super) fn reference(&self, id: &str) -> Option<Reference> {
        if let Some(entry) = self.entries.get(id) {
            return Some(Reference {
                path: entry.path.clone(),
                kind: Some(entry.kind.clone()),
                target: Some(entry.id.clone()),
                absolute: true,
                ..Reference::default()
            });
        }
        let summary = &self.data["paths"][id];
        let crate_id = summary["crate_id"].as_u64()?;
        let dependency = &self.data["external_crates"][crate_id.to_string()];
        let crate_name = dependency["name"].as_str()?;
        let mut parts: Vec<_> = array(&summary["path"])
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect();
        if !parts.is_empty() {
            parts.remove(0);
        }
        let edges: Vec<_> = self
            .dependencies
            .dependencies
            .iter()
            .filter(|edge| {
                edge.from == self.package
                    && (edge.alias == crate_name || edge.to.name.replace('-', "_") == crate_name)
            })
            .collect();
        let candidates: BTreeSet<_> = edges.iter().map(|edge| &edge.to).collect();
        let kind = text(&summary["kind"]);
        let url = dependency["html_root_url"]
            .as_str()
            .map(|root| rustdoc_url(root, crate_name, &parts, kind));
        let package = if candidates.len() == 1 {
            let target = candidates.first()?;
            PackageSelector {
                ecosystem: Some(target.ecosystem.clone()),
                name: target.name.clone(),
                version: Some(target.version.clone()),
            }
        } else {
            PackageSelector {
                ecosystem: Some(Ecosystem::Cargo),
                name: crate_name.to_owned(),
                version: None,
            }
        };
        Some(Reference {
            package: Some(package),
            path: parts,
            kind: Some(normalized_kind(kind, None).to_owned()),
            absolute: true,
            url,
            ..Reference::default()
        })
    }

    pub(super) fn signature_references(
        &self,
        kind: &str,
        value: &Value,
        own: &str,
    ) -> Vec<Reference> {
        if matches!(kind, "module" | "macro" | "proc_macro") {
            return Vec::new();
        }
        let mut references = BTreeSet::new();
        fn ids(value: &Value, output: &mut BTreeSet<u64>) {
            match value {
                Value::Object(fields) => {
                    if let Some(id) = fields.get("id").and_then(Value::as_u64)
                        && (fields.contains_key("path") || fields.contains_key("name"))
                    {
                        output.insert(id);
                    }
                    for (_, value) in fields {
                        ids(value, output);
                    }
                }
                Value::Array(fields) => fields.iter().for_each(|value| ids(value, output)),
                _ => {}
            }
        }
        ids(value, &mut references);
        if matches!(tag(&value["kind"]).0, "tuple") {
            for child in children(kind, value) {
                ids(&self.index[child]["inner"]["struct_field"], &mut references);
            }
        }
        references
            .into_iter()
            .map(|id| id.to_string())
            .filter(|id| id != own)
            .filter_map(|id| self.reference(&id))
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect()
    }

    pub(super) fn native_links(&self, item: &Value, docs: &mut Documentation) {
        if let Some(links) = item["links"].as_object() {
            let public = grain_core::public_markdown(&docs.markdown);
            for (label, id) in links {
                let Some(reference) = id.as_u64().and_then(|id| self.reference(&id.to_string()))
                else {
                    continue;
                };
                if let Some(link) = docs.links.iter_mut().find(|link| {
                    link.reference.url.is_none() && link.label == label.trim_matches('`')
                }) {
                    for block in &mut docs.content {
                        block.visit_references_mut(&mut |item| {
                            if item == &link.reference {
                                *item = reference.clone();
                            }
                        });
                    }
                    link.reference = reference;
                } else {
                    let label_marker = format!("[{label}]");
                    let private =
                        docs.markdown.contains(&label_marker) && !public.contains(&label_marker);
                    docs.links.push(DocLink {
                        label: label.clone(),
                        private,
                        reference,
                    });
                }
            }
        }
    }
}

fn rustdoc_url(root: &str, crate_name: &str, path: &[String], kind: &str) -> String {
    let root = root.trim_end_matches('/');
    let (name, parent) = path
        .split_last()
        .map_or(("", &[][..]), |(name, parent)| (name.as_str(), parent));
    if kind == "module" || name.is_empty() {
        let module = path
            .iter()
            .map(|part| format!("{part}/"))
            .collect::<String>();
        format!("{root}/{crate_name}/{module}index.html")
    } else {
        let directory = parent
            .iter()
            .map(|part| format!("{part}/"))
            .collect::<String>();
        let prefix = match kind {
            "function" => "fn",
            "type_alias" => "type",
            "constant" => "constant",
            _ => kind,
        };
        format!("{root}/{crate_name}/{directory}{prefix}.{name}.html")
    }
}
