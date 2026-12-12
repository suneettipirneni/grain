use grain_model::{Reference, TypeExpression, TypeReference};
use serde_json::Value;

use super::Document;

pub(super) fn expression(
    doc: &Document<'_>,
    owner: &str,
    native: &Value,
    render: impl Fn(&Value) -> String,
    self_type: Option<&Reference>,
) -> Option<TypeExpression> {
    if native.is_null() {
        return None;
    }
    // Run the normal formatter with markers in compiler-resolved names. This
    // gives each occurrence a position without searching for matching text.
    let mut annotated = native.clone();
    let mut links = Vec::new();
    if let Some(params) = annotated
        .get_mut("generics")
        .and_then(|g| g.get_mut("params"))
        .and_then(Value::as_array_mut)
    {
        for param in params {
            if let Some(reference) = param["name"]
                .as_str()
                .and_then(|name| doc.generic_reference(owner, name))
            {
                record(&mut param["name"], reference, &mut links);
            }
        }
    }
    mark(doc, owner, &mut annotated, &mut links, self_type);
    let marked = render(&annotated);
    let mut rendered = marked.split('\0');
    let mut text = rendered.next().unwrap_or_default().to_owned();
    let mut references = Vec::new();
    while let Some(marker) = rendered.next() {
        let link = marker
            .parse::<usize>()
            .ok()
            .and_then(|index| links.get(index));
        let tail = rendered.next();
        let (Some(link), Some(tail)) = (link, tail) else {
            return Some(TypeExpression {
                text: render(native),
                references: links,
            });
        };
        let start = text.len();
        text.push_str(&link.spelling);
        references.push(TypeReference {
            span: Some([start, text.len()]),
            ..link.clone()
        });
        text.push_str(tail);
    }
    let original = render(native);
    if text != original {
        // An unknown compiler node may have been displayed as raw JSON.
        return Some(TypeExpression {
            text: original,
            references: links,
        });
    }
    Some(TypeExpression { text, references })
}

fn mark(
    doc: &Document<'_>,
    owner: &str,
    native: &mut Value,
    links: &mut Vec<TypeReference>,
    self_type: Option<&Reference>,
) {
    match native {
        Value::Object(fields) => {
            if let Some(id) = fields.get("id").and_then(Value::as_u64)
                && let Some(reference) = doc.reference(&id.to_string())
            {
                let key = if fields.contains_key("path") {
                    "path"
                } else {
                    "name"
                };
                if let Some(name) = fields.get_mut(key) {
                    record(name, reference, links);
                }
            }
            if let Some(projection) = fields.get_mut("qualified_path")
                && let (Some(name), Some(trait_id)) = (
                    projection["name"].as_str(),
                    projection["trait"]["id"].as_u64(),
                )
                && let Some(reference) = doc.associated_type(trait_id, name)
            {
                record(&mut projection["name"], reference, links);
            }
            for (key, value) in fields.iter_mut() {
                if key == "outlives" && value.is_array() {
                    for lifetime in value.as_array_mut().unwrap() {
                        if let Some(reference) = lifetime
                            .as_str()
                            .and_then(|name| doc.generic_reference(owner, name))
                        {
                            record(lifetime, reference, links);
                        }
                    }
                } else if key == "primitive"
                    && let Some(name) = value.as_str()
                {
                    let reference = Reference {
                        path: vec![name.to_owned()],
                        kind: Some("builtin".to_owned()),
                        url: Some(format!(
                            "https://doc.rust-lang.org/std/primitive.{name}.html"
                        )),
                        absolute: true,
                        ..Reference::default()
                    };
                    record(value, reference, links);
                } else if matches!(
                    key.as_str(),
                    "generic" | "lifetime" | "outlives" | "len" | "expr"
                ) && let Some(name) = value.as_str()
                    && let Some(reference) = if name == "Self" {
                        self_type.cloned()
                    } else {
                        doc.generic_reference(owner, name)
                    }
                {
                    record(value, reference, links);
                }
            }
            for value in fields.values_mut() {
                mark(doc, owner, value, links, self_type);
            }
        }
        Value::Array(values) => {
            if let [name, value] = values.as_slice()
                && name == "self"
            {
                let receiver = crate::render::ty(value);
                // Preserve rustdoc's shorthand receiver in the excerpt.
                if receiver == "Self" || receiver.starts_with('&') && receiver.ends_with("Self") {
                    return;
                }
            }
            for value in values {
                mark(doc, owner, value, links, self_type);
            }
        }
        _ => {}
    }
}

fn record(name: &mut Value, reference: Reference, links: &mut Vec<TypeReference>) {
    if let Some(spelling) = name.as_str().filter(|value| !value.is_empty()) {
        let position = links.len();
        links.push(TypeReference {
            spelling: spelling.to_owned(),
            span: None,
            reference,
        });
        *name = format!("\0{position}\0").into();
    }
}
