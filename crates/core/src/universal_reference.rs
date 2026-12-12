use std::collections::{BTreeMap, BTreeSet};

use grain_model::{ApiModel, Release, Symbol, SymbolId};
use serde_json::{Map, Value, json};

use crate::{markdown::filename, surface::Surface};

pub fn render_universal_reference(model: &ApiModel, minimum: Release) -> BTreeMap<String, String> {
    let surface = Surface::new(model);
    let mut pages = BTreeMap::new();
    let mut locations = BTreeMap::new();
    let mut content = Vec::new();

    for package in &model.packages {
        let coordinate = package.id.coordinate();
        let file = filename(&coordinate).replace(".md", ".yml");
        let mut api = BTreeMap::new();
        for export in &package.exports {
            if let Some((release, Some(symbol))) = surface.exposed(export)
                && release >= minimum
            {
                locations.entry(&symbol.id).or_insert_with(|| file.clone());
                api.entry(export.path.clone())
                    .or_insert_with(Vec::new)
                    .push((symbol, release));
            }
        }
        content.push((package, coordinate, file, api));
    }

    let mut toc = Vec::new();
    for (package, coordinate, file, api) in content {
        let root = api
            .get(&Vec::new())
            .and_then(|entries| entries.first())
            .map(|(symbol, _)| symbol.id.0.clone())
            .unwrap_or_else(|| coordinate.clone());
        toc.push(json!({ "name": package.id.name, "uid": root }));
        let mut items = BTreeMap::<&SymbolId, Value>::new();
        let mut route_ids = BTreeMap::new();
        for (path, entries) in &api {
            for (symbol, release) in entries {
                if locations[&symbol.id] != file || items.contains_key(&symbol.id) {
                    continue;
                }
                let parent = if path.is_empty() {
                    None
                } else {
                    Some(
                        route_ids
                            .get(&path[..path.len() - 1])
                            .copied()
                            .unwrap_or(root.as_str()),
                    )
                };
                route_ids
                    .entry(path.clone())
                    .or_insert(symbol.id.0.as_str());
                let mut item = render_item(
                    symbol,
                    path,
                    &package.language,
                    &root,
                    *release,
                    parent,
                    &locations,
                );
                if path.is_empty() {
                    item["name"] = json!(package.id.name);
                    item["fullName"] = json!(package.id.name);
                }
                items.insert(&symbol.id, item);
            }
        }
        let mut children = BTreeMap::<String, Vec<String>>::new();
        for (id, item) in &items {
            if let Some(parent) = item["parent"].as_str() {
                children
                    .entry(parent.to_owned())
                    .or_default()
                    .push(id.0.clone());
            }
        }
        for (id, item) in &mut items {
            if let Some(children) = children.get(&id.0) {
                item["children"] = json!(children);
            }
        }
        let mut references = BTreeSet::new();
        for id in items.keys() {
            let symbol = surface.symbols[*id];
            for reference in symbol.signature.references.iter().chain(
                symbol
                    .documentation
                    .links
                    .iter()
                    .map(|link| &link.reference),
            ) {
                if let Some(target) = &reference.target
                    && let Some(href) = locations.get(target).filter(|href| **href != file)
                {
                    references.insert((target, href));
                }
            }
        }
        let references: Vec<_> = references.into_iter().map(|(target, href)| json!({
            "uid": target.0,
            "name": surface.symbols.get(target).map(|symbol| symbol.name.as_str()).unwrap_or(&target.0),
            "href": href
        })).collect();
        let mut items: Vec<_> = items.into_values().collect();
        if let Some(index) = items.iter().position(|item| item["uid"] == root) {
            items[..=index].rotate_right(1);
        } else {
            items.insert(
                0,
                json!({
                "uid": root, "name": package.id.name, "fullName": package.id.name,
                "langs": [package.language], "type": "package",
                }),
            );
        }
        let mut document = json!({ "items": items });
        if !references.is_empty() {
            document["references"] = json!(references);
        }
        pages.insert(
            file,
            format!("### YamlMime:UniversalReference\n{document:#}\n"),
        );
    }
    pages.insert(
        "toc.yml".to_owned(),
        format!("{:#}\n", json!({ "items": toc })),
    );
    pages
}

fn render_item(
    symbol: &Symbol,
    path: &[String],
    language: &str,
    root: &str,
    release: Release,
    parent: Option<&str>,
    locations: &BTreeMap<&SymbolId, String>,
) -> Value {
    let name = path.last().unwrap_or(&symbol.name);
    let full_name = if path.is_empty() {
        name.clone()
    } else {
        path.join(".")
    };
    let language = if language == "typescript" {
        "typeScript"
    } else {
        language
    };
    let kind = if path.is_empty() {
        "package"
    } else {
        kind(symbol)
    };
    let mut data = json!({
        "uid": symbol.id.0,
        "name": name,
        "fullName": full_name,
        "langs": [language],
        "type": kind,
    });
    if let Some(parent) = parent {
        data["parent"] = json!(parent);
        data["package"] = json!(root);
    }
    if matches!(release, Release::Alpha | Release::Beta) {
        data["isPreview"] = json!(true);
    }
    if !symbol.documentation.summary.is_empty() {
        data["summary"] = json!(symbol.documentation.summary);
    }
    let remarks = symbol
        .documentation
        .sections
        .iter()
        .filter(|section| section.kind == "remarks")
        .map(|section| section.markdown.as_str())
        .collect::<Vec<_>>()
        .join("\n\n");
    let links: Vec<_> = symbol
        .documentation
        .links
        .iter()
        .filter(|link| !link.private)
        .filter_map(|link| {
            let target = link
                .reference
                .target
                .as_ref()
                .filter(|target| locations.contains_key(target))?;
            let url = target.0.replace('%', "%25").replace('#', "%23");
            Some(format!("[{}](xref:{url})", link.label.replace(']', "\\]")))
        })
        .collect();
    let remarks = [remarks, links.join("\n\n")]
        .into_iter()
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n");
    if !remarks.is_empty() {
        data["remarks"] = json!(remarks);
    }
    let examples: Vec<_> = symbol
        .documentation
        .sections
        .iter()
        .filter(|section| matches!(section.kind.as_str(), "example" | "examples"))
        .map(|section| &section.markdown)
        .collect();
    if !examples.is_empty() {
        data["example"] = json!(examples);
    }
    if let Some(deprecation) = &symbol.deprecation
        && let Some(note) = &deprecation.note
    {
        data["deprecated"] = json!({ "content": note });
    }
    if kind != "package" {
        let mut syntax = Map::new();
        syntax.insert("content".to_owned(), json!(symbol.signature.text));
        if let Some(result) = &symbol.signature.result {
            syntax.insert(
                "return".to_owned(),
                json!({
                    "type": [result],
                    "description": description(symbol, "returns", None),
                }),
            );
        }
        if !symbol.signature.parameters.is_empty() {
            syntax.insert(
                "parameters".to_owned(),
                json!(symbol.signature.parameters.iter().map(|parameter| json!({
                "id": parameter.name, "type": [parameter.type_text], "optional": parameter.optional,
                "description": description(symbol, "param", Some(&parameter.name)),
            })).collect::<Vec<_>>()),
            );
        }
        data["syntax"] = Value::Object(syntax);
    }
    data
}

fn description<'a>(symbol: &'a Symbol, kind: &str, name: Option<&str>) -> &'a str {
    symbol
        .documentation
        .sections
        .iter()
        .find(|section| section.kind == kind && section.name.as_deref() == name)
        .map_or("", |section| &section.markdown)
}

fn kind(symbol: &Symbol) -> &'static str {
    match symbol.kind.as_str() {
        "class" | "struct" | "union" => "class",
        "interface" | "trait" => "interface",
        "enum" => "enum",
        "field" | "enum-member" => "field",
        "method" | "call-signature" => "method",
        "constructor" => "constructor",
        "namespace" | "module" | "implementation" => "namespace",
        "property" | "index-signature" => "property",
        "function" | "macro" | "procedural-macro" => "function",
        "type-alias" | "associated-type" | "trait-alias" => "typealias",
        _ => "variable",
    }
}
