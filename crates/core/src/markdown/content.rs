use std::{collections::BTreeMap, fmt::Write};

use grain_model::{DocNode, SymbolId};

use super::{excerpt::html, route};

pub(super) fn render(page: &mut String, nodes: &[DocNode], routes: &BTreeMap<&SymbolId, String>) {
    page.push_str("<div class=\"grain-documentation\">\n");
    for item in nodes {
        write_node(page, item, routes);
        page.push('\n');
    }
    page.push_str("</div>\n\n");
}

fn write_node(output: &mut String, node: &DocNode, routes: &BTreeMap<&SymbolId, String>) {
    let attribute = |key: &str| node.attributes.get(key).and_then(serde_json::Value::as_str);
    let destination = node.reference.as_ref().and_then(|reference| {
        route(reference, routes).or_else(|| {
            reference.url.as_deref().filter(|url| {
                !url.contains(':')
                    && !url.starts_with("//")
                    && (url.starts_with(['.', '/', '#'])
                        || url.ends_with(".md")
                        || url.ends_with(".html"))
            })
        })
    });
    let tag = match node.kind.as_str() {
        "paragraph" => "p",
        "code" => "code",
        "code-block" => "pre",
        "blockquote" => "blockquote",
        "list" => "ul",
        "ordered-list" => "ol",
        "list-item" => "li",
        "emphasis" => "em",
        "strong" => "strong",
        "strikethrough" => "del",
        "definition-list" => "dl",
        "definition-term" => "dt",
        "definition" => "dd",
        "table" => "table",
        "table-head" => "thead",
        "table-row" => "tr",
        "table-cell" => "td",
        "link" if destination.is_some() => "a",
        "heading" => "h4",
        "section" => "section",
        "admonition" => "aside",
        "soft-break" => {
            output.push('\n');
            return;
        }
        "hard-break" => {
            output.push_str("<br>");
            return;
        }
        "rule" => {
            output.push_str("<hr>");
            return;
        }
        "image" => {
            if let Some(url) = attribute("url")
                .filter(|url| url.starts_with("https://") || url.starts_with("http://"))
            {
                let alt = node
                    .children
                    .iter()
                    .filter_map(|child| child.text.as_deref())
                    .collect::<String>();
                let _ = write!(output, "<img src=\"{}\" alt=\"{}\">", html(url), html(&alt));
            }
            return;
        }
        _ => "",
    };
    if !tag.is_empty() {
        let _ = write!(output, "<{tag}");
        match tag {
            "a" => {
                if let Some(destination) = destination {
                    let _ = write!(output, " href=\"{}\"", html(destination));
                }
            }
            "ol" => {
                if let Some(start) = node
                    .attributes
                    .get("start")
                    .and_then(serde_json::Value::as_u64)
                {
                    let _ = write!(output, " start=\"{start}\"");
                }
            }
            _ => {}
        }
        output.push('>');
    }
    if matches!(tag, "section" | "aside") {
        let role = attribute("role").unwrap_or("");
        let title = match role {
            "param" => "Parameter",
            "typeParam" => "Type parameter",
            "example" => "Example",
            "returns" => "Returns",
            "remarks" => "Remarks",
            "see" => "See also",
            "deprecated" => "Deprecated",
            "versionadded" | "versionchanged" | "versionremoved" => "",
            role => role,
        };
        if let Some(name) = attribute("name") {
            if matches!(role, "param" | "typeParam") {
                let _ = write!(
                    output,
                    "<h4>{} <code>{}</code></h4>",
                    html(title),
                    html(name)
                );
            } else {
                let _ = write!(output, "<h4>{}</h4>", html(name));
            }
        } else if !title.is_empty() {
            let _ = write!(output, "<h4>{}</h4>", html(title));
        }
    }
    if tag == "pre" {
        let language: String = attribute("language")
            .unwrap_or("")
            .chars()
            .take_while(|character| {
                character.is_ascii_alphanumeric() || *character == '-' || *character == '_'
            })
            .collect();
        let _ = write!(output, "<code class=\"language-{language}\">");
    }
    if let Some(text) = &node.text {
        output.push_str(&html(text));
    }
    let header_row = tag == "thead" && !node.children.iter().any(|child| child.kind == "table-row");
    if header_row {
        output.push_str("<tr>");
    }
    for child in &node.children {
        write_node(output, child, routes);
    }
    if header_row {
        output.push_str("</tr>");
    }
    if tag == "pre" {
        output.push_str("</code>");
    }
    if !tag.is_empty() {
        let _ = write!(output, "</{tag}>");
    }
}
