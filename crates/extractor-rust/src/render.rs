mod types;

use grain_model::{Parameter, Signature};
use serde_json::Value;

pub fn text(value: &Value) -> &str {
    value.as_str().unwrap_or("")
}

pub fn array(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

pub fn tag(value: &Value) -> (&str, &Value) {
    value
        .as_object()
        .and_then(|inner| inner.iter().next())
        .map_or((text(value), &Value::Null), |(kind, value)| {
            (kind.as_str(), value)
        })
}

fn join(values: &Value, format: impl Fn(&Value) -> String, separator: &str) -> String {
    array(values)
        .iter()
        .map(format)
        .collect::<Vec<_>>()
        .join(separator)
}

fn present(flag: &Value, word: &str) -> String {
    flag.as_bool()
        .filter(|flag| *flag)
        .map_or_else(String::new, |_| format!("{word} "))
}

fn nonempty(text: String, prefix: &str, suffix: &str) -> String {
    if text.is_empty() {
        text
    } else {
        format!("{prefix}{text}{suffix}")
    }
}

pub use types::{argument, bound, generic, path, predicate, ty};
use types::{bounds, where_part};

fn header(data: &Value) -> String {
    let mut result = format!(
        "{}{}{}",
        present(&data["is_const"], "const"),
        present(&data["is_async"], "async"),
        present(&data["is_unsafe"], "unsafe")
    );
    let (abi, options) = tag(&data["abi"]);
    if !abi.is_empty() && abi != "Rust" {
        let unwind = if options["unwind"] == true {
            "-unwind"
        } else {
            ""
        };
        result.push_str(&format!("extern \"{abi}{unwind}\" "));
    }
    result
}

fn parameters(sig: &Value) -> Vec<Parameter> {
    let mut parameters: Vec<_> = array(&sig["inputs"])
        .iter()
        .map(|value| Parameter {
            default: None,
            name: text(&value[0]).to_owned(),
            type_text: ty(&value[1]),
            r#type: None,
            optional: false,
            variadic: false,
        })
        .collect();
    if sig["is_c_variadic"] == true {
        parameters.push(Parameter {
            default: None,
            name: String::new(),
            type_text: "...".to_owned(),
            r#type: None,
            optional: false,
            variadic: true,
        });
    }
    parameters
}

fn return_type(value: &Value) -> String {
    nonempty(ty(value), " -> ", "")
}

pub fn signature(kind: &str, name: &str, value: &Value, index: &Value) -> Signature {
    render_signature(kind, name, value, index, false, false)
}

pub fn render_signature(
    kind: &str,
    name: &str,
    value: &Value,
    index: &Value,
    split_inputs: bool,
    split_where: bool,
) -> Signature {
    let data = &value["generics"];
    let type_parameters: Vec<_> = array(&data["params"])
        .iter()
        .filter(|param| param["kind"]["type"]["is_synthetic"] != true)
        .map(generic)
        .collect();
    let generics = nonempty(type_parameters.join(", "), "<", ">");
    let where_clause = where_part(data, split_where);
    let mut result = Signature {
        type_parameters,
        ..Signature::default()
    };
    let signature = match kind {
        "module" => format!("mod {name}"),
        "struct" | "enum" | "union" => {
            let mut declaration = format!("{kind} {name}{generics}");
            if let ("tuple", fields) = tag(&value["kind"]) {
                let fields: Vec<_> = array(fields)
                    .iter()
                    .map(|id| {
                        let field = &index[id.to_string()]["inner"]["struct_field"];
                        if field.is_null() {
                            "_".to_owned()
                        } else {
                            ty(field)
                        }
                    })
                    .collect();
                declaration.push_str(&format!("({})", fields.join(", ")));
            }
            declaration + &where_clause
        }
        "variant" => {
            let variant = match tag(&value["kind"]) {
                ("tuple", fields) => {
                    let types = join(
                        fields,
                        |id| ty(&index[id.to_string()]["inner"]["struct_field"]),
                        ", ",
                    );
                    format!("{name}({types})")
                }
                _ => name.to_owned(),
            };
            variant + &nonempty(text(&value["discriminant"]["expr"]).to_owned(), " = ", "")
        }
        "struct_field" => format!("{name}: {}", ty(value)),
        "function" => {
            result.parameters = parameters(&value["sig"]);
            let output = &value["sig"]["output"];
            result.result = (!output.is_null()).then(|| ty(output));
            let inputs: Vec<_> = result
                .parameters
                .iter()
                .map(
                    |param| match (param.name.as_str(), param.type_text.as_str()) {
                        ("", _) => param.type_text.clone(),
                        ("self", "Self") => "self".to_owned(),
                        ("self", data) if data.starts_with('&') && data.ends_with("Self") => {
                            format!("{}self", &data[..data.len() - 4])
                        }
                        _ => format!("{}: {}", param.name, param.type_text),
                    },
                )
                .collect();
            let inputs = if split_inputs && !inputs.is_empty() {
                format!("\n    {},\n", inputs.join(",\n    "))
            } else {
                inputs.join(", ")
            };
            format!(
                "{}fn {name}{generics}({inputs}){}{where_clause}",
                header(&value["header"]),
                return_type(output)
            )
        }
        "trait" => format!(
            "{}{}trait {name}{generics}{}{where_clause}",
            present(&value["is_unsafe"], "unsafe"),
            present(&value["is_auto"], "auto"),
            bounds(&value["bounds"])
        ),
        "trait_alias" => format!(
            "trait {name}{generics} = {}{where_clause}",
            join(&value["params"], bound, " + ")
        ),
        "type_alias" => format!(
            "type {name}{generics}{where_clause} = {}",
            ty(&value["type"])
        ),
        "assoc_type" => format!(
            "type {name}{generics}{}{where_clause}{}",
            bounds(&value["bounds"]),
            nonempty(ty(&value["type"]), " = ", "")
        ),
        "constant" | "assoc_const" => {
            let expr = value["const"]["expr"]
                .as_str()
                .or_else(|| value["value"].as_str())
                .unwrap_or("");
            format!(
                "const {name}: {}{}",
                ty(&value["type"]),
                nonempty(expr.to_owned(), " = ", "")
            )
        }
        "static" => format!(
            "{}static {}{name}: {}",
            present(&value["is_unsafe"], "unsafe"),
            present(&value["is_mutable"], "mut"),
            ty(&value["type"])
        ),
        "impl" => {
            let trait_name = path(&value["trait"]);
            let trait_part = if trait_name.is_empty() {
                String::new()
            } else {
                format!(
                    "{}{trait_name} for ",
                    if value["is_negative"] == true {
                        "!"
                    } else {
                        ""
                    }
                )
            };
            format!(
                "{}impl{generics} {trait_part}{}{where_clause}",
                present(&value["is_unsafe"], "unsafe"),
                ty(&value["for"])
            )
        }
        "macro" => value.as_str().unwrap_or(name).to_owned(),
        "proc_macro" => format!(
            "{} macro {name}{}",
            text(&value["kind"]),
            nonempty(
                join(&value["helpers"], |value| text(value).to_owned(), ", "),
                " [",
                "]"
            )
        ),
        "extern_type" => format!("extern type {name}"),
        "extern_crate" => format!("extern crate {}", text(&value["name"])),
        _ => format!("{kind} {name}"),
    };
    result.text = signature;
    result
}
