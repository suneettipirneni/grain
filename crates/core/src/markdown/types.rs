use std::{collections::BTreeMap, fmt::Write};

use grain_model::{Parameter, Signature, SymbolId, TypeExpression};

use super::{anchor, escape, route};

pub(super) fn render(
    page: &mut String,
    signature: &Signature,
    routes: &BTreeMap<&SymbolId, String>,
) {
    let mut types = String::new();
    if let Some(result) = &signature.result_type {
        line(&mut types, "Returns", result, routes);
    }
    if let Some(declared) = &signature.declared_type {
        line(&mut types, "Type", declared, routes);
    }
    for parameter in &signature.parameters {
        parameter_line(&mut types, parameter, routes, false);
    }
    for generic in &signature.generics {
        if let Some(binding) = &generic.binding {
            let _ = writeln!(
                types,
                "- <a id=\"{}\"></a>**Type parameter** {}",
                anchor(binding),
                escape(&generic.declaration)
            );
        }
        for bound in &generic.bounds {
            line(
                &mut types,
                &format!("Bound on {}", generic.name),
                bound,
                routes,
            );
        }
        if let Some(default) = &generic.default {
            line(
                &mut types,
                &format!("Default for {}", generic.name),
                default,
                routes,
            );
        }
    }
    for constraint in &signature.constraints {
        line(&mut types, "Constraint", constraint, routes);
    }
    for entry in &signature.heritage {
        line(&mut types, &entry.kind, &entry.r#type, routes);
    }
    if !types.is_empty() {
        let _ = writeln!(page, "{types}");
    }
}

pub(super) fn parameter_line(
    output: &mut String,
    parameter: &Parameter,
    routes: &BTreeMap<&SymbolId, String>,
    always: bool,
) {
    let label = format!(
        "Parameter {}{}{}",
        if parameter.variadic { "..." } else { "" },
        parameter.name,
        if parameter.optional {
            " (optional)"
        } else {
            ""
        }
    );
    let linked = parameter
        .r#type
        .as_ref()
        .is_some_and(|expression| line(output, &label, expression, routes));
    if !linked && (always || parameter.default.is_some()) {
        let _ = writeln!(
            output,
            "- **{}** {}",
            escape(&label),
            escape(&parameter.type_text)
        );
    }
    if let Some(default) = &parameter.default {
        let _ = writeln!(
            output,
            "- **Default for {}** {} ({})",
            escape(&parameter.name),
            escape(&default.text),
            escape(&default.origin)
        );
    }
}

fn line(
    output: &mut String,
    label: &str,
    expression: &TypeExpression,
    routes: &BTreeMap<&SymbolId, String>,
) -> bool {
    let mut ordered = expression
        .references
        .iter()
        .filter_map(|link| {
            let destination = route(&link.reference, routes)?;
            let [start, end] = link.span?;
            (expression.text.get(start..end) == Some(link.spelling.as_str())).then_some((
                start,
                end,
                destination,
            ))
        })
        .collect::<Vec<_>>();
    if ordered.is_empty() {
        return false;
    }
    ordered.sort_unstable();
    let mut cursor = 0;
    let _ = write!(output, "- **{}** ", escape(label));
    for (start, end, destination) in ordered {
        if start < cursor {
            continue;
        }
        let _ = write!(
            output,
            "{}[{}]({})",
            escape(&expression.text[cursor..start]),
            escape(&expression.text[start..end]),
            destination
        );
        cursor = end;
    }
    let _ = writeln!(output, "{}", escape(&expression.text[cursor..]));
    true
}
