use std::{collections::BTreeMap, fmt::Write};

use grain_model::{EntryPoint, Package, Release, Symbol, SymbolId};

use crate::surface::Surface;

use super::{escape, route};

type MemberGroups<'a> = BTreeMap<&'static str, Vec<(&'a str, &'a str)>>;
type Location<'a> = (Option<&'a EntryPoint>, &'a [String]);

pub(super) struct Navigation<'a> {
    groups: BTreeMap<Location<'a>, MemberGroups<'a>>,
}

impl<'a> Navigation<'a> {
    pub(super) fn new(
        package: &'a Package,
        surface: &Surface<'a>,
        routes: &'a BTreeMap<&SymbolId, String>,
        minimum: Release,
    ) -> Self {
        let mut groups = BTreeMap::<_, BTreeMap<_, Vec<_>>>::new();
        for export in &package.exports {
            let Some((name, parents)) = export.path.split_last() else {
                continue;
            };
            let Some((_, Some(symbol))) = surface
                .exposed(export)
                .filter(|(release, _)| *release >= minimum)
            else {
                continue;
            };
            let kind = match symbol.kind.as_str() {
                "constructor" => "Constructors",
                "property" | "field" | "attribute" => "Properties",
                "method" => "Methods",
                "event" => "Events",
                "variant" | "enum-member" => "Variants",
                "implementation"
                    if symbol
                        .extensions
                        .get("rust")
                        .is_some_and(|rust| rust["is_synthetic"] == true) =>
                {
                    "Auto trait implementations"
                }
                "implementation"
                    if symbol
                        .extensions
                        .get("rust")
                        .is_some_and(|rust| rust["is_blanket"] == true) =>
                {
                    "Blanket implementations"
                }
                "implementation"
                    if symbol
                        .relations
                        .iter()
                        .any(|relation| relation.kind == "implements") =>
                {
                    "Trait implementations"
                }
                "implementation" => "Implementations",
                _ => "Members",
            };
            let label = if symbol.kind == "implementation" {
                &symbol.signature.text
            } else {
                name
            };
            groups
                .entry((export.entry_point.as_ref(), parents))
                .or_default()
                .entry(kind)
                .or_default()
                .push((label.as_str(), routes[&symbol.id].as_str()));
        }
        Self { groups }
    }

    pub(super) fn render(&self, page: &mut String, entry: Option<&EntryPoint>, path: &[String]) {
        if let Some(groups) = self.groups.get(&(entry, path)) {
            for (kind, entries) in groups {
                let _ = writeln!(page, "### {kind}\n");
                for (name, location) in entries {
                    let _ = writeln!(page, "- [{}]({location})", escape(name));
                }
                page.push('\n');
            }
        }
    }
}

pub(super) fn metadata(page: &mut String, symbol: &Symbol, routes: &BTreeMap<&SymbolId, String>) {
    let mut rows = String::new();
    if let Some(source) = &symbol.source {
        let label = format!("{}:{}", escape(&source.file), source.start[0]);
        if let Some(url) = source
            .url
            .as_deref()
            .filter(|url| url.starts_with("https://") || url.starts_with("http://"))
        {
            let _ = writeln!(rows, "- **Source** [{label}]({url})");
        } else {
            let _ = writeln!(rows, "- **Source** {label}");
        }
    }
    if let Some(sphinx) = symbol.extensions.get("sphinx") {
        for (key, label) in [("source_url", "Source"), ("url", "Published documentation")] {
            if let Some(url) = sphinx[key]
                .as_str()
                .filter(|url| url.starts_with("https://") || url.starts_with("http://"))
            {
                let destination = url.replace('(', "%28").replace(')', "%29");
                let _ = writeln!(rows, "- [{label}]({destination})");
            }
        }
    }
    if let Some(source) = symbol
        .extensions
        .get("jsdoc")
        .and_then(|metadata| metadata.get("source"))
        && let (Some(file), Some(line)) = (source["file"].as_str(), source["line"].as_u64())
    {
        let _ = writeln!(rows, "- **Documentation source** {}:{line}", escape(file));
    }
    if let Some(deprecation) = &symbol.deprecation {
        let _ = write!(rows, "- **Deprecated**");
        if let Some(since) = &deprecation.since {
            let _ = write!(rows, " since {}", escape(since));
        }
        if let Some(note) = &deprecation.note {
            let _ = write!(rows, " — {}", escape(note));
        }
        rows.push('\n');
    }
    if let Some(rust) = symbol.extensions.get("rust") {
        for (key, label) in [
            ("stability", "Stability"),
            ("const_stability", "Const stability"),
        ] {
            let stability = &rust[key];
            if let Some(since) = stability["since"].as_str() {
                let _ = writeln!(rows, "- **{label}** since {}", escape(since));
            } else if let Some(feature) = stability["feature"].as_str() {
                let _ = writeln!(rows, "- **{label}** feature `{}`", escape(feature));
            }
        }
        if let Some(methods) = rust["provided_trait_methods"].as_array() {
            let names = methods
                .iter()
                .filter_map(serde_json::Value::as_str)
                .map(escape)
                .collect::<Vec<_>>();
            if !names.is_empty() {
                let _ = writeln!(rows, "- **Provided methods** {}", names.join(", "));
            }
        }
    }
    for relation in symbol
        .relations
        .iter()
        .filter(|relation| relation.kind != "emits")
    {
        if let Some(destination) = route(&relation.target, routes) {
            let target = relation.target.path.join(".");
            let label = if target.is_empty() {
                "Declaration"
            } else {
                &target
            };
            let _ = writeln!(
                rows,
                "- **{}** [{}]({destination})",
                escape(&relation.kind),
                escape(label)
            );
        }
    }
    if !rows.is_empty() {
        let _ = writeln!(page, "{rows}");
    }
}

pub(super) fn events(page: &mut String, symbol: &Symbol, routes: &BTreeMap<&SymbolId, String>) {
    let events: Vec<_> = symbol
        .relations
        .iter()
        .filter(|relation| relation.kind == "emits")
        .filter_map(|relation| {
            Some((
                relation.target.path.last()?,
                route(&relation.target, routes)?,
            ))
        })
        .collect();
    if !events.is_empty() {
        page.push_str("### Events\n\n");
        for (name, destination) in events {
            let _ = writeln!(page, "- [{}]({destination})", escape(name));
        }
        page.push('\n');
    }
}
