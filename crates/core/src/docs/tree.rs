use grain_model::{DocNode, DocSection, Reference};
use pulldown_cmark::{CodeBlockKind, Event, Options, Parser, RefDefs, Tag};
use serde_json::json;

use super::parse_reference;

pub(super) fn content(
    intro: &str,
    sections: &[DocSection],
    raw: &str,
    shortcuts: &[&str],
) -> Vec<DocNode> {
    let visible = super::public_markdown(raw);
    let full = Parser::new(&visible);
    let definitions = full.reference_definitions();
    let mut content = parse(intro, definitions, shortcuts);
    content.extend(
        sections
            .iter()
            .filter(|section| section.kind != "privateRemarks")
            .map(|section| {
                let mut node = node("section");
                node.attributes
                    .insert("role".to_owned(), json!(section.kind));
                if let Some(name) = &section.name {
                    node.attributes.insert("name".to_owned(), json!(name));
                }
                node.children = if section.kind == "example" && section.name.is_none() {
                    jsdoc_example(&section.markdown, definitions, shortcuts)
                } else {
                    parse(&section.markdown, definitions, shortcuts)
                };
                node
            }),
    );
    content
}

// Unlike a Markdown "Examples" heading, an unfenced JSDoc @example is
// literal source. Parsing it as prose loses blank lines and operators.
fn jsdoc_example(markdown: &str, definitions: &RefDefs<'_>, shortcuts: &[&str]) -> Vec<DocNode> {
    let mut nodes = Vec::new();
    let mut source = markdown;
    if let Some((caption, body)) = markdown
        .strip_prefix("<caption>")
        .and_then(|rest| rest.split_once("</caption>"))
    {
        nodes = parse(caption.trim(), definitions, shortcuts);
        source = body.trim_start_matches(['\r', '\n']);
    }
    if source.lines().any(|line| {
        let line = line.trim_start();
        line.starts_with("```") || line.starts_with("~~~")
    }) {
        nodes.extend(parse(source, definitions, shortcuts));
    } else if !source.is_empty() {
        let mut block = with_attribute("code-block", "language", json!("js"));
        block.children.push(text("text", source));
        nodes.push(block);
    }
    nodes
}

fn parse(markdown: &str, definitions: &RefDefs<'_>, shortcuts: &[&str]) -> Vec<DocNode> {
    let mut stack = vec![node("document")];
    let parser = Parser::new_with_broken_link_callback(
        markdown,
        Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_DEFINITION_LIST,
        Some(|link: pulldown_cmark::BrokenLink<'_>| {
            let reference = link.reference.into_string();
            if let Some(definition) = definitions.get(&reference) {
                return Some((
                    definition.dest.to_string().into(),
                    definition.title.as_deref().unwrap_or("").to_owned().into(),
                ));
            }
            (reference.starts_with('`')
                || reference.contains("::")
                || reference.contains('#')
                || shortcuts.contains(&reference.as_str()))
            .then(|| (reference.into(), "".into()))
        }),
    );
    for event in parser {
        match event {
            Event::Start(tag) => stack.push(container(tag)),
            Event::End(_) => {
                let item = stack.pop().expect("balanced Markdown events");
                stack.last_mut().expect("document root").children.push(item);
            }
            event => {
                let parent = stack.last_mut().expect("document root");
                match event {
                    Event::Text(value) if parent.kind != "code-block" && parent.kind != "link" => {
                        inline_text(&mut parent.children, &value);
                    }
                    Event::Text(value) => parent.children.push(text("text", &value)),
                    Event::Code(value) => parent.children.push(text("code", &value)),
                    Event::Html(value) | Event::InlineHtml(value) => {
                        parent.children.push(text("html", &value));
                    }
                    Event::SoftBreak => parent.children.push(node("soft-break")),
                    Event::HardBreak => parent.children.push(node("hard-break")),
                    Event::Rule => parent.children.push(node("rule")),
                    _ => {}
                }
            }
        }
    }
    stack.pop().expect("document root").children
}

fn container(tag: Tag<'_>) -> DocNode {
    match tag {
        Tag::Paragraph => node("paragraph"),
        Tag::Heading { level, .. } => with_attribute("heading", "level", json!(level as u8)),
        Tag::BlockQuote(_) => node("blockquote"),
        Tag::CodeBlock(CodeBlockKind::Fenced(info)) => {
            with_attribute("code-block", "language", json!(info.as_ref()))
        }
        Tag::CodeBlock(_) => node("code-block"),
        Tag::List(Some(start)) => with_attribute("ordered-list", "start", json!(start)),
        Tag::List(None) => node("list"),
        Tag::Item => node("list-item"),
        Tag::Table(_) => node("table"),
        Tag::TableHead => node("table-head"),
        Tag::TableRow => node("table-row"),
        Tag::TableCell => node("table-cell"),
        Tag::DefinitionList => node("definition-list"),
        Tag::DefinitionListTitle => node("definition-term"),
        Tag::DefinitionListDefinition => node("definition"),
        Tag::Emphasis => node("emphasis"),
        Tag::Strong => node("strong"),
        Tag::Strikethrough => node("strikethrough"),
        Tag::Link { dest_url, .. } => DocNode {
            reference: Some(
                if dest_url.starts_with(['/', '#', '.'])
                    || dest_url.ends_with(".md")
                    || dest_url.ends_with(".html")
                {
                    Reference {
                        url: Some(dest_url.to_string()),
                        ..Reference::default()
                    }
                } else {
                    parse_reference(&dest_url)
                },
            ),
            ..node("link")
        },
        Tag::Image { dest_url, .. } => with_attribute("image", "url", json!(dest_url.as_ref())),
        Tag::HtmlBlock => node("html-block"),
        _ => node("group"),
    }
}

fn inline_text(children: &mut Vec<DocNode>, mut value: &str) {
    while let Some(start) = value.find("{@") {
        let rest = &value[start + 2..];
        let Some((tagged, tail)) = rest.split_once('}') else {
            break;
        };
        let (tag, argument) = tagged
            .split_once(char::is_whitespace)
            .unwrap_or((tagged, ""));
        if !matches!(tag, "link" | "linkcode" | "linkplain") {
            children.push(text("text", &value[..value.len() - tail.len()]));
            value = tail;
            continue;
        }
        if start != 0 {
            children.push(text("text", &value[..start]));
        }
        let (target, label) = argument.split_once('|').unwrap_or((argument, argument));
        children.push(DocNode {
            reference: Some(parse_reference(target)),
            children: vec![text(
                if tag == "linkcode" { "code" } else { "text" },
                label.trim(),
            )],
            ..node("link")
        });
        value = tail;
    }
    if !value.is_empty() {
        children.push(text("text", value));
    }
}

fn node(kind: &str) -> DocNode {
    DocNode {
        kind: kind.to_owned(),
        ..DocNode::default()
    }
}

fn text(kind: &str, value: &str) -> DocNode {
    DocNode {
        text: Some(value.to_owned()),
        ..node(kind)
    }
}

fn with_attribute(kind: &str, key: &str, value: serde_json::Value) -> DocNode {
    DocNode {
        attributes: [(key.to_owned(), value)].into(),
        ..node(kind)
    }
}
