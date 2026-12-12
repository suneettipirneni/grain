use std::{collections::BTreeMap, fmt::Write};

use grain_model::{Symbol, SymbolId};

use super::{escape, excerpt, navigation, route, types};

pub(super) fn render(
    page: &mut String,
    symbol: &Symbol,
    language: &str,
    routes: &BTreeMap<&SymbolId, String>,
) {
    if !symbol.inherited_members.is_empty() {
        page.push_str("### Inherited members\n\n");
        for member in &symbol.inherited_members {
            let label = member.target.path.join(".");
            let label = if label.is_empty() {
                "Declaration"
            } else {
                &label
            };
            if let Some(destination) = route(&member.target, routes) {
                let _ = writeln!(page, "- [{}]({destination})\n", escape(label));
            } else {
                let _ = writeln!(page, "- {}\n", escape(label));
            }
            if let Some(signature) = &member.signature {
                excerpt::render(page, signature, language, routes);
                types::render(page, signature, routes);
            }
        }
    }
    if symbol.events.is_empty() {
        navigation::events(page, symbol, routes);
        return;
    }
    page.push_str("### Events\n\n");
    for event in &symbol.events {
        if let Some(destination) = event
            .target
            .as_ref()
            .and_then(|target| route(target, routes))
        {
            let _ = writeln!(page, "#### [{}]({destination})\n", escape(&event.name));
        } else {
            let _ = writeln!(page, "#### {}\n", escape(&event.name));
        }
        for parameter in &event.parameters {
            types::parameter_line(page, parameter, routes, true);
        }
        page.push('\n');
    }
}
