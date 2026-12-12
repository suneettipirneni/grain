mod bindings;
mod spans;

use grain_model::{GenericParameter, Heritage, Reference, Signature, TypeExpression};
use serde_json::{Value, json};

use super::{Document, children};
use crate::render::{argument, array, bound, generic, path, predicate, tag, text, ty};

impl Document<'_> {
    pub(super) fn signature_types(
        &self,
        id: &str,
        kind: &str,
        value: &Value,
        signature: &mut Signature,
    ) {
        let self_type = self.enclosing_type(id);
        // Decide breaks on the unmarked declaration. The span pass temporarily
        // replaces resolved names with markers of a different length. Keep
        // compact impl names for paths and IDs.
        let head = signature.text.split(" where ").next().unwrap_or_default();
        let split_inputs = kind == "function" && head.chars().count() > 88;
        let split_where = matches!(
            kind,
            "function" | "impl" | "trait" | "struct" | "enum" | "union"
        );
        if let Some(excerpt) = spans::expression(
            self,
            id,
            value,
            |value| {
                crate::render::render_signature(
                    kind,
                    &self.entries[id].name,
                    value,
                    self.index,
                    split_inputs,
                    split_where,
                )
                .text
            },
            self_type.as_ref(),
        ) {
            signature.text = excerpt.text;
            signature.excerpt_references = excerpt.references;
        }
        let expression = |value: &Value, render: fn(&Value) -> String| {
            spans::expression(self, id, value, render, self_type.as_ref())
        };
        match kind {
            "function" => {
                for (parameter, native) in signature
                    .parameters
                    .iter_mut()
                    .zip(array(&value["sig"]["inputs"]))
                {
                    parameter.r#type = expression(&native[1], ty);
                }
                signature.result_type = expression(&value["sig"]["output"], ty);
            }
            "struct_field" => signature.declared_type = expression(value, ty),
            "type_alias" | "assoc_type" | "constant" | "assoc_const" | "static" => {
                signature.declared_type = expression(&value["type"], ty);
            }
            "trait" => {
                signature
                    .heritage
                    .extend(array(&value["bounds"]).iter().filter_map(|value| {
                        Some(Heritage {
                            kind: "extends".to_owned(),
                            r#type: expression(value, bound)?,
                        })
                    }));
            }
            "impl" => {
                signature.heritage.extend(
                    [
                        expression(&value["trait"], path).map(|r#type| Heritage {
                            kind: "implements".to_owned(),
                            r#type,
                        }),
                        expression(&value["for"], ty).map(|r#type| Heritage {
                            kind: "implementation-of".to_owned(),
                            r#type,
                        }),
                    ]
                    .into_iter()
                    .flatten(),
                );
            }
            _ => {}
        }
        signature.generics =
            array(&value["generics"]["params"])
                .iter()
                .filter_map(|parameter| {
                    let (kind, data) = tag(&parameter["kind"]);
                    if data["is_synthetic"] == true {
                        return None;
                    }
                    let mut bounds: Vec<_> = array(&data["bounds"])
                        .iter()
                        .filter_map(|value| expression(value, bound))
                        .collect();
                    bounds.extend(expression(&data["type"], ty));
                    bounds.extend(array(&data["outlives"]).iter().filter_map(|lifetime| {
                        expression(&json!({"lifetime":lifetime}), argument)
                    }));
                    Some(GenericParameter {
                        name: text(&parameter["name"]).to_owned(),
                        kind: kind.to_owned(),
                        declaration: generic(parameter),
                        binding: self
                            .generic_reference(id, text(&parameter["name"]))
                            .and_then(|reference| reference.target),
                        bounds,
                        default: if kind == "const" {
                            data["default"].as_str().map(|text| TypeExpression {
                                text: text.to_owned(),
                                references: Vec::new(),
                            })
                        } else {
                            expression(&data["default"], ty)
                        },
                    })
                })
                .collect();
        signature.constraints = array(&value["generics"]["where_predicates"])
            .iter()
            .filter_map(|value| expression(value, predicate))
            .collect();
    }

    // Keep arguments distinct from the impl's own generic declarations.
    // A concrete impl can bind trait slots even when it declares no generics.
    pub(super) fn impl_arguments(&self, id: &str, path: &Value) -> Vec<Value> {
        let definition = path["id"].as_u64().map(|key| &self.index[key.to_string()]);
        let params = definition
            .map(|item| {
                let (_, body) = tag(&item["inner"]);
                array(&body["generics"]["params"])
            })
            .unwrap_or_default();
        let self_type = self.enclosing_type(id);
        array(&path["args"]["angle_bracketed"]["args"])
            .iter()
            .enumerate()
            .filter_map(|(index, arg)| {
                let expression = spans::expression(self, id, arg, argument, self_type.as_ref())?;
                Some(json!({
                    "parameter":params.get(index).and_then(|param|param["name"].as_str()),
                    "kind":tag(arg).0,
                    "value":expression
                }))
            })
            .collect()
    }

    fn enclosing_type(&self, id: &str) -> Option<Reference> {
        let entry = &self.entries[id];
        let implementation = if entry.kind == "implementation" {
            id
        } else {
            entry.parent.as_deref()?
        };
        let container = &self.index[implementation]["inner"]["impl"]["for"]["resolved_path"];
        self.reference(&container["id"].as_u64()?.to_string())
    }

    fn associated_type(&self, trait_id: u64, name: &str) -> Option<Reference> {
        let value = &self.index[trait_id.to_string()]["inner"]["trait"];
        children("trait", value).into_iter().find_map(|member| {
            let item = &self.index[&member];
            (item["name"] == name && tag(&item["inner"]).0 == "assoc_type")
                .then(|| self.reference(&member))
                .flatten()
        })
    }
}
