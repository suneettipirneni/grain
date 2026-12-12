use serde_json::Value;

use super::{array, header, join, nonempty, parameters, present, return_type, tag, text};

pub fn path(value: &Value) -> String {
    let name = value["path"]
        .as_str()
        .or(value["name"].as_str())
        .unwrap_or("");
    format!("{name}{}", args(&value["args"]))
}

fn args(value: &Value) -> String {
    match tag(value) {
        ("angle_bracketed", value) => {
            let arguments = array(&value["args"]).iter().map(argument);
            let constraints = array(&value["constraints"]).iter().map(|constraint| {
                let name = text(&constraint["name"]);
                let args = args(&constraint["args"]);
                let (kind, binding) = tag(&constraint["binding"]);
                match kind {
                    "equality" => format!("{name}{args} = {}", argument(binding)),
                    "constraint" => format!("{name}{args}: {}", join(binding, bound, " + ")),
                    _ => format!("{name}{args}"),
                }
            });
            nonempty(
                arguments.chain(constraints).collect::<Vec<_>>().join(", "),
                "<",
                ">",
            )
        }
        ("parenthesized", value) => {
            let output = return_type(&value["output"]);
            format!("({}){output}", join(&value["inputs"], ty, ", "))
        }
        ("return_type_notation", _) => "(..)".to_owned(),
        _ => String::new(),
    }
}

pub fn argument(value: &Value) -> String {
    match tag(value) {
        ("type", value) => ty(value),
        ("constant", value) => text(&value["expr"]).to_owned(),
        ("lifetime", value) => text(value).to_owned(),
        ("infer", _) => "_".to_owned(),
        _ => value.to_string(),
    }
}

pub fn ty(value: &Value) -> String {
    match tag(value) {
        ("resolved_path", value) => path(value),
        ("generic" | "primitive", value) => text(value).to_owned(),
        ("tuple", values) => {
            let comma = if array(values).len() == 1 { "," } else { "" };
            format!("({}{comma})", join(values, ty, ", "))
        }
        ("slice", value) => format!("[{}]", ty(value)),
        ("array", value) => format!("[{}; {}]", ty(&value["type"]), text(&value["len"])),
        ("borrowed_ref", value) => format!(
            "&{}{}{}",
            nonempty(text(&value["lifetime"]).to_owned(), "", " "),
            present(&value["is_mutable"], "mut"),
            ty(&value["type"])
        ),
        ("raw_pointer", value) => format!(
            "*{} {}",
            if value["is_mutable"] == true {
                "mut"
            } else {
                "const"
            },
            ty(&value["type"])
        ),
        ("infer", _) => "_".to_owned(),
        ("pat" | "pattern", value) => format!(
            "{} is {}",
            ty(&value["type"]),
            text(&value["__pat_unstable_do_not_use"])
        ),
        ("impl_trait", values) => format!("impl {}", join(values, bound, " + ")),
        ("dyn_trait", value) => {
            let mut parts: Vec<_> = array(&value["traits"])
                .iter()
                .map(|value| {
                    format!(
                        "{}{}",
                        for_params(&value["generic_params"]),
                        path(&value["trait"])
                    )
                })
                .collect();
            if let Some(lifetime) = value["lifetime"].as_str() {
                parts.push(lifetime.to_owned());
            }
            format!("dyn {}", parts.join(" + "))
        }
        ("qualified_path", value) => {
            let name = text(&value["name"]);
            let args = args(&value["args"]);
            let self_type = ty(&value["self_type"]);
            let trait_name = path(&value["trait"]);
            if trait_name.is_empty() {
                format!("{self_type}::{name}{args}")
            } else {
                format!("<{self_type} as {trait_name}>::{name}{args}")
            }
        }
        ("function_pointer", value) => {
            let sig = &value["sig"];
            format!(
                "{}{}fn({}){}",
                for_params(&value["generic_params"]),
                header(&value["header"]),
                parameters(sig)
                    .iter()
                    .map(|param| param.type_text.as_str())
                    .collect::<Vec<_>>()
                    .join(", "),
                return_type(&sig["output"])
            )
        }
        _ if value.is_null() => String::new(),
        _ => value.to_string(),
    }
}

pub fn bound(value: &Value) -> String {
    match tag(value) {
        ("outlives", value) => text(value).to_owned(),
        ("trait_bound", value) => {
            let modifier = match text(&value["modifier"]) {
                "maybe" => "?",
                "maybe_const" => "~const ",
                _ => "",
            };
            format!(
                "{}{modifier}{}",
                for_params(&value["generic_params"]),
                path(&value["trait"])
            )
        }
        ("use", values) => format!(
            "use<{}>",
            join(values, |value| text(tag(value).1).to_owned(), ", ")
        ),
        _ => value.to_string(),
    }
}

pub fn generic(value: &Value) -> String {
    let name = text(&value["name"]);
    let (kind, data) = tag(&value["kind"]);
    match kind {
        "lifetime" => format!(
            "{name}{}",
            nonempty(
                join(&data["outlives"], |value| text(value).to_owned(), " + "),
                ": ",
                ""
            )
        ),
        "type" => format!(
            "{name}{}{}",
            bounds(&data["bounds"]),
            nonempty(ty(&data["default"]), " = ", "")
        ),
        "const" => format!(
            "const {name}: {}{}",
            ty(&data["type"]),
            nonempty(text(&data["default"]).to_owned(), " = ", "")
        ),
        _ => name.to_owned(),
    }
}

pub(super) fn for_params(values: &Value) -> String {
    nonempty(join(values, generic, ", "), "for<", "> ")
}

pub(super) fn bounds(values: &Value) -> String {
    nonempty(join(values, bound, " + "), ": ", "")
}

pub(super) fn where_part(value: &Value, multiline: bool) -> String {
    if multiline {
        return nonempty(
            join(&value["where_predicates"], predicate, ",\n    "),
            "\nwhere\n    ",
            ",",
        );
    }
    nonempty(
        join(&value["where_predicates"], predicate, ", "),
        " where ",
        "",
    )
}

pub fn predicate(value: &Value) -> String {
    match tag(value) {
        ("bound_predicate", value) => format!(
            "{}{}{}",
            for_params(&value["generic_params"]),
            ty(&value["type"]),
            bounds(&value["bounds"])
        ),
        ("lifetime_predicate", value) => format!(
            "{}: {}",
            text(&value["lifetime"]),
            join(&value["outlives"], |value| text(value).to_owned(), " + ")
        ),
        ("eq_predicate", value) => format!("{} = {}", ty(&value["lhs"]), argument(&value["rhs"])),
        _ => value.to_string(),
    }
}
