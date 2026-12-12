use std::{collections::BTreeMap, fmt::Write};

use grain_model::{Signature, SymbolId};

use super::route;

pub(super) fn render(
    page: &mut String,
    signature: &Signature,
    language: &str,
    routes: &BTreeMap<&SymbolId, String>,
) {
    let text = &signature.text;
    let language: String = language
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || *ch == '-')
        .collect();
    let mut links: Vec<_> = signature
        .excerpt_references
        .iter()
        .filter_map(|link| {
            let [start, end] = link.span?;
            (start < end && text.get(start..end) == Some(link.spelling.as_str())).then_some((
                start,
                end,
                route(&link.reference, routes)?,
            ))
        })
        .collect();
    if links.is_empty() {
        let mut fence = "```".to_owned();
        while text.contains(&fence) {
            fence.push('`');
        }
        let _ = writeln!(page, "{fence}{language}\n{text}\n{fence}\n");
        return;
    }
    links.sort_unstable_by_key(|&(start, end, _)| (start, std::cmp::Reverse(end)));
    let _ = write!(page, "<pre><code class=\"language-{language}\">");
    let mut cursor = 0;
    for (start, end, destination) in links {
        if start < cursor {
            continue;
        }
        let _ = write!(
            page,
            "{}<a href=\"{}\">{}</a>",
            html(&text[cursor..start]),
            html(destination),
            html(&text[start..end])
        );
        cursor = end;
    }
    let _ = writeln!(page, "{}</code></pre>\n", html(&text[cursor..]));
}

pub(super) fn html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}
