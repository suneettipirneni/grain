use grain_model::{Reference, Signature, Symbol};

use super::{Document, array, text};

fn binding_kind(kind: &str) -> &'static str {
    match kind {
        "lifetime" => "lifetime-parameter",
        "const" => "const-parameter",
        _ => "type-parameter",
    }
}

impl Document<'_> {
    pub(in super::super) fn generic_symbols(&self, owner: &Symbol) -> Vec<Symbol> {
        owner
            .signature
            .generics
            .iter()
            .filter_map(|parameter| {
                let id = parameter.binding.clone()?;
                let mut path = owner.path.clone();
                path.push(parameter.name.clone());
                Some(Symbol {
                    inherited_members: Vec::new(),
                    events: Vec::new(),
                    id,
                    name: parameter.name.clone(),
                    kind: binding_kind(&parameter.kind).to_owned(),
                    path,
                    parent: Some(owner.id.clone()),
                    visibility: owner.visibility,
                    release: owner.release,
                    hidden: owner.hidden,
                    overload: None,
                    signature: Signature {
                        text: parameter.declaration.clone(),
                        declared_type: parameter.default.clone(),
                        constraints: parameter.bounds.clone(),
                        ..Signature::default()
                    },
                    documentation: Default::default(),
                    deprecation: None,
                    source: None,
                    relations: Vec::new(),
                    extensions: Default::default(),
                })
            })
            .collect()
    }

    pub(super) fn generic_reference(&self, id: &str, name: &str) -> Option<Reference> {
        if let Some(reference) = grain_core::rust_builtin_lifetime(name) {
            return Some(reference);
        }
        let mut current = Some(id);
        while let Some(id) = current {
            let entry = self.entries.get(id)?;
            let parameters = super::tag(&self.index[id]["inner"]).1;
            if let Some(parameter) =
                array(&parameters["generics"]["params"])
                    .iter()
                    .find(|parameter| {
                        text(&parameter["name"]) == name
                            && parameter["kind"]["type"]["is_synthetic"] != true
                    })
            {
                let kind = binding_kind(super::tag(&parameter["kind"]).0);
                let mut path = entry.path.clone();
                path.push(name.to_owned());
                return Some(Reference {
                    target: Some(
                        self.package
                            .symbol_id(&path, kind, Some(&entry.binding_scope)),
                    ),
                    path,
                    kind: Some(kind.to_owned()),
                    absolute: true,
                    ..Reference::default()
                });
            }
            current = entry.parent.as_deref();
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use crate::convert::{RUSTDOC_FORMAT, convert};
    use grain_model::{Ecosystem, PackageId};
    use serde_json::json;

    #[test]
    fn distinguishes_lifetimes_types_constants_and_builtin_lifetimes() {
        let model = json!({"format_version":RUSTDOC_FORMAT,"root":0,"index":{
            "0":{"name":"sample","inner":{"module":{"is_crate":true,"items":[1]}}},
            "1":{"name":"borrow","visibility":"public","inner":{"function":{
                "generics":{"params":[
                    {"name":"'a","kind":{"lifetime":{"outlives":["'static"]}}},
                    {"name":"T","kind":{"type":{}}},
                    {"name":"N","kind":{"const":{"type":{"primitive":"usize"}}}}
                ],"where_predicates":[{"lifetime_predicate":{"lifetime":"'a","outlives":["'static"]}}]},
                "sig":{"inputs":[["input",{"borrowed_ref":{"lifetime":"'a","type":{"generic":"T"}}}],
                    ["additional_argument",{"primitive":"usize"}]],
                    "output":{"tuple":[
                        {"borrowed_ref":{"lifetime":"'static","type":{"primitive":"str"}}},
                        {"borrowed_ref":{"lifetime":"'_","type":{"generic":"T"}}}
                    ]}}
            }}}
        }});
        let pkg = convert(
            &model,
            PackageId::new(Ecosystem::Cargo, "sample", "1.0.0"),
            &Default::default(),
        )
        .unwrap();
        let sig = &pkg
            .symbols
            .iter()
            .find(|s| s.name == "borrow")
            .unwrap()
            .signature;
        assert!(
            sig.text
                .contains("(\n    input: &'a T,\n    additional_argument: usize,\n)")
        );
        assert!(sig.text.ends_with("\nwhere\n    'a: 'static,"));
        for link in &sig.excerpt_references {
            let [start, end] = link.span.unwrap();
            assert_eq!(sig.text[start..end], link.spelling);
        }
        assert_eq!(
            sig.excerpt_references[0].reference.target,
            sig.generics[0].binding
        );
        assert!(sig.excerpt_references.iter().any(|link| {
            link.spelling == "usize"
                && link
                    .reference
                    .url
                    .as_deref()
                    .unwrap()
                    .ends_with("primitive.usize.html")
        }));
        for (param, kind) in
            sig.generics
                .iter()
                .zip(["lifetime-parameter", "type-parameter", "const-parameter"])
        {
            let binding = pkg
                .symbols
                .iter()
                .find(|s| Some(&s.id) == param.binding.as_ref())
                .unwrap();
            assert_eq!(binding.kind, kind);
        }
        let input = sig.parameters[0].r#type.as_ref().unwrap();
        assert_eq!(
            input.references[0].reference.target,
            sig.generics[0].binding
        );
        let output = sig.result_type.as_ref().unwrap();
        for name in ["'static", "'_"] {
            let link = output
                .references
                .iter()
                .find(|r| r.spelling == name)
                .unwrap();
            assert_eq!(link.reference.package.as_ref().unwrap().name, "core");
            assert!(
                link.reference
                    .url
                    .as_deref()
                    .unwrap()
                    .starts_with("https://doc.rust-lang.org/")
            );
            assert!(link.reference.target.is_none());
        }
        assert!(
            sig.generics[0].bounds[0].references[0]
                .reference
                .url
                .is_some()
        );
    }
}
