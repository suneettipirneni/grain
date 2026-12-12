use std::collections::BTreeSet;

use grain_core::parse_docs_for_language;
use grain_model::{Export, Release};
use serde_json::Value;

use super::{Document, children, hidden, own_release};
use crate::render::{path, tag};

impl Document<'_> {
    pub(super) fn public_exports(&self, root: &str) -> Vec<Export> {
        let mut exports = Vec::new();
        self.add_exports(
            root,
            &[],
            Release::Public,
            &mut BTreeSet::new(),
            &mut exports,
        );
        exports.sort_by(|a, b| (&a.path, &a.target).cmp(&(&b.path, &b.target)));
        exports.dedup_by(|a, b| a.path == b.path && a.target == b.target);
        exports
    }

    fn add_exports(
        &self,
        id: &str,
        public_path: &[String],
        inherited_release: Release,
        active: &mut BTreeSet<String>,
        exports: &mut Vec<Export>,
    ) {
        let item = &self.index[id];
        if hidden(item) || !active.insert(id.to_owned()) {
            return;
        }
        let release = inherited_release.min(own_release(item).unwrap_or_default());
        let target = self.reference(id);
        if let Some(target) = target {
            exports.push(Export {
                entry_point: None,
                path: public_path.to_vec(),
                target,
                type_only: false,
                glob: false,
                generated: false,
                release: (release != Release::Public).then_some(release),
                documentation: None,
            });
        }
        self.export_members(id, public_path, release, active, exports);
        active.remove(id);
    }

    fn export_members(
        &self,
        id: &str,
        public_path: &[String],
        release: Release,
        active: &mut BTreeSet<String>,
        exports: &mut Vec<Export>,
    ) {
        let (kind, value) = tag(&self.index[id]["inner"]);
        let offset = exports.len();
        let mut globs = Vec::new();
        let implementations = crate::render::array(&value["implementations"])
            .iter()
            .filter_map(|id| id.as_u64().map(|id| id.to_string()))
            .filter(|child| {
                self.entries
                    .get(child)
                    .is_some_and(|entry| entry.parent.as_deref() == Some(id))
            });
        for child in children(kind, value).into_iter().chain(implementations) {
            let item = &self.index[&child];
            let (member_kind, member) = tag(&item["inner"]);
            if hidden(item) {
                continue;
            }
            let visible = item["visibility"] == "public"
                || match kind {
                    "enum" | "variant" | "trait" => item["visibility"] == "default",
                    "impl" => !value["trait"].is_null() && item["visibility"] == "default",
                    _ => false,
                };
            if member_kind == "impl" {
                let trait_name = path(&member["trait"]);
                if kind == "trait" {
                    let mut aliased = public_path.to_vec();
                    aliased.push(self.entries[&child].name.clone());
                    self.add_exports(&child, &aliased, release, active, exports);
                } else if trait_name.is_empty() {
                    self.export_members(
                        &child,
                        public_path,
                        release.min(own_release(item).unwrap_or_default()),
                        active,
                        exports,
                    );
                } else {
                    // A public type can implement a private local trait.
                    if member["trait"]["id"].as_u64().is_some_and(|id| {
                        self.entries.contains_key(&id.to_string())
                            && !self.publicly_named(&id.to_string(), &mut BTreeSet::new())
                    }) {
                        continue;
                    }
                    let mut aliased = public_path.to_vec();
                    aliased.push(format!("impl {trait_name}"));
                    self.add_exports(&child, &aliased, release, active, exports);
                }
                continue;
            }
            if !visible {
                continue;
            }
            if member_kind == "use" {
                if member["is_glob"] == true {
                    globs.push((item, member));
                } else {
                    self.export_use(item, member, public_path, release, active, exports);
                }
                continue;
            }
            if let Some(entry) = self.entries.get(&child) {
                let mut aliased = public_path.to_vec();
                aliased.push(entry.name.clone());
                self.add_exports(&child, &aliased, release, active, exports);
            }
        }
        if !globs.is_empty() {
            let mut expanded = Vec::new();
            for (item, member) in globs {
                self.export_use(item, member, public_path, release, active, &mut expanded);
            }
            let visible = self.merge_globs(&exports[offset..], expanded, public_path.len());
            exports.extend(visible);
        }
    }

    fn export_use(
        &self,
        item: &Value,
        member: &Value,
        public_path: &[String],
        release: Release,
        active: &mut BTreeSet<String>,
        exports: &mut Vec<Export>,
    ) {
        let Some(target) = member["id"].as_u64().map(|id| id.to_string()) else {
            return;
        };
        if hidden(&self.index[&target]) {
            return;
        }
        let release = release.min(own_release(item).unwrap_or_default());
        if member["is_glob"] == true {
            if !self.entries.contains_key(&target) {
                if let Some(target) = self.reference(&target) {
                    exports.push(Export {
                        entry_point: None,
                        path: public_path.to_vec(),
                        target,
                        glob: true,
                        generated: false,
                        type_only: false,
                        release: (release != Release::Public).then_some(release),
                        documentation: None,
                    });
                }
                return;
            }
            if active.insert(target.clone()) {
                self.export_members(&target, public_path, release, active, exports);
                active.remove(&target);
            }
            return;
        }
        let Some(alias) = member["name"].as_str().filter(|name| *name != "_") else {
            return;
        };
        let mut aliased = public_path.to_vec();
        aliased.push(alias.to_owned());
        let position = exports.len();
        self.add_exports(&target, &aliased, release, active, exports);
        if let Some(export) = exports.get_mut(position)
            && let Some(markdown) = item["docs"].as_str()
        {
            let mut docs = parse_docs_for_language(markdown, "rust", &[]).documentation;
            self.native_links(item, &mut docs);
            export.documentation = Some(docs);
        }
    }

    fn publicly_named(&self, id: &str, active: &mut BTreeSet<String>) -> bool {
        if !active.insert(id.to_owned()) {
            return false;
        }
        let entry = &self.entries[id];
        let item = &self.index[id];
        if hidden(item) {
            return false;
        }
        if item["visibility"] == "public"
            && entry
                .parent
                .as_ref()
                .is_none_or(|parent| self.publicly_named(parent, active))
        {
            return true;
        }
        self.index
            .as_object()
            .into_iter()
            .flatten()
            .any(|(use_id, value)| {
                let reexport = &value["inner"]["use"];
                reexport["id"].as_u64() == id.parse().ok()
                    && value["visibility"] == "public"
                    && !hidden(value)
                    && self.entries.iter().any(|(parent, _)| {
                        crate::render::array(&self.index[parent]["inner"]["module"]["items"])
                            .iter()
                            .any(|child| child.as_u64() == use_id.parse().ok())
                            && self.publicly_named(parent, active)
                    })
            })
    }
}
