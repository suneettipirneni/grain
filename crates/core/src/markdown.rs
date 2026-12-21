mod content;
mod excerpt;
mod navigation;
mod types;
mod views;

use std::{collections::BTreeMap, fmt::Write};

use grain_model::{ApiModel, Documentation, Reference, Release, SymbolId, valid_link_url};

use crate::surface::Surface;

pub fn render_markdown(model: &ApiModel, minimum: Release) -> BTreeMap<String, String> {
    let surface = Surface::new(model);
    let mut pages = BTreeMap::new();
    let mut routes = BTreeMap::new();
    for package in &model.packages {
        let file = filename(&package.id.coordinate());
        for export in &package.exports {
            if let Some((release, Some(symbol))) = surface.exposed(export)
                && release >= minimum
            {
                routes
                    .entry(&symbol.id)
                    .or_insert_with(|| format!("{file}#{}", anchor(&symbol.id)));
            }
        }
    }

    let mut bindings: Vec<_> = surface
        .symbols
        .values()
        .filter(|symbol| crate::is_generic_binding(&symbol.kind))
        .collect();
    bindings.sort_unstable_by_key(|s| &s.id);
    for symbol in bindings {
        if let Some(parent) = symbol.parent.as_ref().and_then(|parent| routes.get(parent))
            && let Some((file, _)) = parent.split_once('#')
        {
            let destination = format!("{file}#{}", anchor(&symbol.id));
            routes.insert(&symbol.id, destination);
        }
    }

    let mut index = "# API reference\n\n".to_owned();
    for package in &model.packages {
        let display = package.id.coordinate();
        let file = filename(&display);
        let _ = writeln!(index, "- [{}]({file})", escape(&display));
        let mut page = format!("# {}\n\n", escape(&display));
        let navigation = navigation::Navigation::new(package, &surface, &routes, minimum);
        let mut rendered = std::collections::BTreeSet::new();
        for export in &package.exports {
            let Some((_, Some(symbol))) = surface
                .exposed(export)
                .filter(|(release, _)| *release >= minimum)
            else {
                continue;
            };
            let mut title = if export.path.is_empty() {
                "Overview".to_owned()
            } else {
                export.path.join(".")
            };
            if let Some(entry) = &export.entry_point {
                title = format!("{} / {title}", entry.label());
            }
            if let Some(overload) = symbol.overload {
                let _ = write!(title, " (overload {overload})");
            }
            let route = &routes[&symbol.id];
            if !route.starts_with(&format!("{file}#")) || !rendered.insert(&symbol.id) {
                let _ = writeln!(page, "- [{}]({route})\n", escape(&title));
                if let Some(docs) = &export.documentation {
                    render_documentation(&mut page, docs, &routes);
                }
                if export.path.is_empty() && export.entry_point.is_some() {
                    navigation.render(&mut page, export.entry_point.as_ref(), &export.path);
                }
                continue;
            }
            let _ = writeln!(
                page,
                "<a id=\"{}\"></a>\n## {}\n",
                anchor(&symbol.id),
                escape(&title)
            );
            excerpt::render(&mut page, &symbol.signature, &package.language, &routes);
            types::render(&mut page, &symbol.signature, &routes);
            navigation::metadata(&mut page, symbol, &routes);
            render_documentation(
                &mut page,
                export
                    .documentation
                    .as_ref()
                    .unwrap_or(&symbol.documentation),
                &routes,
            );
            views::render(&mut page, symbol, &package.language, &routes);
            navigation.render(&mut page, export.entry_point.as_ref(), &export.path);
        }
        pages.insert(file, page);
    }
    pages.insert("index.md".to_owned(), index);
    pages
}

fn render_documentation(
    page: &mut String,
    docs: &Documentation,
    routes: &BTreeMap<&SymbolId, String>,
) {
    let markdown = crate::docs::publication::public_markdown(&docs.markdown);
    if !docs.content.is_empty() {
        content::render(page, &docs.content, routes);
    } else if !markdown.is_empty() {
        let _ = writeln!(page, "{markdown}\n");
    }
    let links: Vec<_> = docs
        .links
        .iter()
        .filter(|link| !link.private)
        .filter_map(|link| route(&link.reference, routes).map(|route| (&link.label, route)))
        .collect();
    if !links.is_empty() {
        page.push_str("Related API\n\n");
        for (label, route) in links {
            let _ = writeln!(page, "- [{}]({route})", escape(label));
        }
        page.push('\n');
    }
}

fn route<'a>(reference: &'a Reference, routes: &'a BTreeMap<&SymbolId, String>) -> Option<&'a str> {
    reference
        .link_url
        .as_deref()
        .filter(|url| valid_link_url(url))
        .or_else(|| {
            reference
                .target
                .as_ref()
                .and_then(|id| routes.get(id).map(String::as_str))
        })
        .or_else(|| {
            reference.url.as_deref().filter(|url| {
                url.starts_with("https://")
                    || url.starts_with("http://")
                    || url.starts_with("mailto:")
            })
        })
}

pub(super) fn filename(coordinate: &str) -> String {
    let name = coordinate.split('@').next_back().unwrap_or("");
    let version: String = name
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(20)
        .collect();
    format!("package-{version}-{:016x}.md", hash(coordinate))
}

fn anchor(id: &SymbolId) -> String {
    format!("symbol-{:016x}", hash(&id.0))
}

fn hash(text: &str) -> u64 {
    text.bytes().fold(0xcbf29ce484222325, |hash, byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x100000001b3)
    })
}

fn escape(text: &str) -> String {
    text.replace('\\', "\\\\")
        .replace('[', "\\[")
        .replace(']', "\\]")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}
