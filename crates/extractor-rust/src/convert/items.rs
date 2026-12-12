use grain_core::parse_docs;
use grain_model::{Release, Source, Visibility};
use serde_json::Value;

use crate::render::{array, tag, text};

pub(super) fn source(span: &Value) -> Option<Source> {
    let file = span["filename"].as_str()?;
    if std::path::Path::new(file).is_absolute() {
        return None;
    }
    Some(Source {
        file: file.to_owned(),
        start: [span["begin"][0].as_u64()?, span["begin"][1].as_u64()?],
        end: [span["end"][0].as_u64()?, span["end"][1].as_u64()?],
        url: None,
    })
}

pub(super) fn visibility(item: &Value) -> Visibility {
    match text(&item["visibility"]) {
        "public" | "default" => Visibility::Public,
        "crate" => Visibility::Package,
        _ if item["visibility"]["restricted"].is_object() => Visibility::Package,
        _ => Visibility::Private,
    }
}

pub(super) fn hidden(item: &Value) -> bool {
    array(&item["attrs"]).iter().any(|attribute| {
        let attribute = attribute
            .as_str()
            .unwrap_or_else(|| text(&attribute["other"]));
        attribute
            .chars()
            .filter(|character| !character.is_whitespace())
            .collect::<String>()
            == "#[doc(hidden)]"
    })
}

pub(super) fn normalized_kind(kind: &str, parent: Option<&str>) -> &'static str {
    match kind {
        "module" => "module",
        "struct" => "struct",
        "enum" => "enum",
        "union" => "union",
        "variant" => "enum-member",
        "function" if matches!(parent, Some("impl" | "trait")) => "method",
        "function" => "function",
        "struct_field" => "field",
        "type_alias" => "type-alias",
        "trait" => "trait",
        "trait_alias" => "trait-alias",
        "assoc_type" => "associated-type",
        "assoc_const" => "associated-constant",
        "constant" => "constant",
        "static" => "static",
        "impl" => "implementation",
        "macro" => "macro",
        "proc_macro" => "procedural-macro",
        "extern_crate" => "external-crate",
        "extern_type" => "external-type",
        "primitive" => "primitive",
        _ => "unknown",
    }
}

pub(super) fn children(kind: &str, value: &Value) -> Vec<String> {
    let owned = match kind {
        "module" | "impl" | "trait" => &value["items"],
        "enum" => &value["variants"],
        "union" => &value["fields"],
        "struct" => match tag(&value["kind"]) {
            ("plain", value) => &value["fields"],
            ("tuple", value) => value,
            _ => &Value::Null,
        },
        "variant" => match tag(&value["kind"]) {
            ("struct", value) => &value["fields"],
            ("tuple", value) => value,
            _ => &Value::Null,
        },
        _ => &Value::Null,
    };
    array(owned)
        .iter()
        .chain(array(&value["impls"]))
        .filter_map(Value::as_u64)
        .map(|id| id.to_string())
        .collect()
}

pub(super) fn is_blanket(value: &Value) -> bool {
    !value["blanket_impl"].is_null()
}

pub(super) fn own_release(item: &Value) -> Option<Release> {
    let markdown = text(&item["docs"]);
    markdown
        .contains('@')
        .then(|| parse_docs(markdown).releases.first().copied())
        .flatten()
}
