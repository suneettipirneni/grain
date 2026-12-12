mod examples;
pub use examples::parse_docs_for_language;
pub(crate) mod publication;
mod reference;
mod tree;

pub use publication::public_markdown;
pub use reference::parse_reference;

use grain_model::{DocLink, DocSection, Documentation, Reference, Release};
use pulldown_cmark::{Event, HeadingLevel, Options, Parser, Tag, TagEnd};

#[derive(Default)]
pub struct ParsedDocs {
    pub documentation: Documentation,
    pub releases: Vec<Release>,
    pub deprecated: Option<String>,
    pub tags: Vec<DocTag>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DocTag {
    pub name: String,
    pub inline: bool,
    pub valid: bool,
}

pub fn parse_docs(markdown: &str) -> ParsedDocs {
    parse_docs_with_known_links(markdown, &[])
}

/// Parse Markdown shortcuts confirmed by a native documentation producer.
pub fn parse_docs_with_known_links(markdown: &str, shortcuts: &[&str]) -> ParsedDocs {
    let mut result = ParsedDocs::default();
    result.documentation.markdown = markdown.to_owned();
    let private = publication::private_ranges(markdown);
    let code_ranges: Vec<_> = Parser::new(markdown)
        .into_offset_iter()
        .filter_map(|(event, range)| match event {
            Event::Code(_) | Event::Start(Tag::CodeBlock(_)) => Some(range),
            _ => None,
        })
        .collect();
    let is_code = |offset| code_ranges.iter().any(|range| range.contains(&offset));
    let mut intro = String::new();
    let mut sections: Vec<DocSection> = Vec::new();
    let mut offset = 0;
    let mut heading = None;
    let headings: Vec<_> = Parser::new(markdown)
        .into_offset_iter()
        .filter_map(|(event, range)| match event {
            Event::Start(Tag::Heading {
                level: HeadingLevel::H1 | HeadingLevel::H2 | HeadingLevel::H3,
                ..
            }) => Some(range),
            _ => None,
        })
        .collect();

    for line_with_end in markdown.split_inclusive('\n') {
        let line = line_with_end.trim();
        let position = offset + line_with_end.len() - line_with_end.trim_start().len();
        let code = is_code(position);
        let is_heading = headings
            .iter()
            .any(|range| range.start >= offset && range.start < offset + line_with_end.len());
        offset += line_with_end.len();

        if !code && let Some(tag) = line.strip_prefix('@') {
            let (tag, value) = tag.split_once(char::is_whitespace).unwrap_or((tag, ""));
            result.tags.push(DocTag {
                name: tag.to_owned(),
                inline: false,
                valid: !matches!(tag, "param" | "typeParam")
                    || value.split_once('-').is_some_and(|(name, description)| {
                        !name.trim().is_empty() && !description.trim().is_empty()
                    }),
            });
            if release_tag(tag).is_some() || is_modifier(tag) {
                let mut modifiers = std::iter::once(tag).chain(
                    value
                        .split_whitespace()
                        .filter_map(|word| word.strip_prefix('@')),
                );
                for tag in &mut modifiers {
                    if let Some(release) = release_tag(tag) {
                        result.releases.push(release);
                    } else if is_modifier(tag) {
                        result.documentation.modifiers.push(tag.to_owned());
                    }
                }
                continue;
            }
            if tag == "deprecated" {
                result.deprecated = Some(value.trim().to_owned());
            }
            let (name, value) = if matches!(tag, "param" | "typeParam") {
                let (name, value) = value
                    .trim()
                    .split_once(char::is_whitespace)
                    .unwrap_or((value.trim(), ""));
                (
                    Some(name.to_owned()),
                    value.trim().trim_start_matches('-').trim(),
                )
            } else {
                (None, value.trim())
            };
            sections.push(DocSection {
                kind: tag.to_owned(),
                name,
                markdown: value.to_owned() + "\n",
            });
            heading = Some(sections.len() - 1);
            continue;
        }
        if !code
            && is_heading
            && let Some(label) = line.strip_prefix('#')
        {
            let label = label
                .trim_start_matches('#')
                .trim()
                .trim_end_matches('#')
                .trim();
            sections.push(DocSection {
                kind: label.to_lowercase().replace(' ', "-"),
                name: Some(label.to_owned()),
                markdown: String::new(),
            });
            heading = Some(sections.len() - 1);
            continue;
        }
        match heading {
            Some(index) => sections[index].markdown.push_str(line_with_end),
            None => intro.push_str(line_with_end),
        }
    }

    for (start, _) in markdown.match_indices("{@") {
        if is_code(start) || start > 0 && markdown.as_bytes()[start - 1] == b'\\' {
            continue;
        }
        let remainder = &markdown[start + 2..];
        let full = remainder.split_once('}');
        let tag = full.map_or_else(|| remainder.lines().next().unwrap_or(""), |(tag, _)| tag);
        let (name, argument) = tag.split_once(char::is_whitespace).unwrap_or((tag, ""));
        result.tags.push(DocTag {
            name: name.to_owned(),
            inline: true,
            valid: full.is_some()
                && (!matches!(name, "link" | "linkcode" | "linkplain")
                    || !argument.trim().is_empty()),
        });
        if full.is_none() {
            continue;
        }
        let private = private.iter().any(|range| range.contains(&start));
        match name {
            "link" | "linkcode" | "linkplain" => {
                let (target, label) = argument.split_once('|').unwrap_or((argument, argument));
                result.documentation.links.push(DocLink {
                    label: label.trim().to_owned(),
                    private,
                    reference: parse_reference(target),
                });
            }
            "inheritDoc" | "inheritdoc" if !private => {
                result.documentation.inherit = Some(parse_reference(argument));
                intro = intro.replace(&markdown[start..start + tag.len() + 3], "");
            }
            _ if !private => {
                result.documentation.sections.push(DocSection {
                    kind: name.to_owned(),
                    name: None,
                    markdown: argument.trim().to_owned(),
                });
            }
            _ => {}
        }
    }

    let parser = Parser::new_with_broken_link_callback(
        markdown,
        Options::empty(),
        Some(|link: pulldown_cmark::BrokenLink<'_>| {
            let reference = link.reference.into_string();
            // Rustdoc-style shortcuts and explicit Grain package schemes.
            (reference.starts_with('`')
                || reference.contains("::")
                || reference.contains('#')
                || shortcuts.contains(&reference.as_str()))
            .then(|| (reference.into(), "".into()))
        }),
    );
    let mut current = None;
    for (event, span) in parser.into_offset_iter() {
        match event {
            Event::Start(Tag::Link { dest_url, .. }) => {
                current = Some(DocLink {
                    label: String::new(),
                    private: private.iter().any(|range| range.contains(&span.start)),
                    reference: if dest_url.starts_with(['/', '#'])
                        || dest_url.starts_with("./")
                        || dest_url.starts_with("../")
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
                });
            }
            Event::Text(text) | Event::Code(text) if current.is_some() => {
                if let Some(link) = &mut current {
                    link.label.push_str(&text);
                }
            }
            Event::End(TagEnd::Link) => {
                if let Some(link) = current.take() {
                    result.documentation.links.push(link);
                }
            }
            _ => {}
        }
    }

    result.documentation.summary = intro
        .trim()
        .split("\n\n")
        .next()
        .unwrap_or("")
        .trim()
        .to_owned();
    for section in &mut sections {
        section.markdown = section.markdown.trim().to_owned();
    }
    sections.append(&mut result.documentation.sections);
    result.documentation.content = tree::content(&intro, &sections, markdown, shortcuts);
    result.documentation.sections = sections;
    result
}

fn release_tag(tag: &str) -> Option<Release> {
    match tag {
        "internal" => Some(Release::Internal),
        "alpha" => Some(Release::Alpha),
        "beta" => Some(Release::Beta),
        "public" => Some(Release::Public),
        _ => None,
    }
}

fn is_modifier(tag: &str) -> bool {
    matches!(
        tag,
        "packageDocumentation"
            | "preapproved"
            | "virtual"
            | "sealed"
            | "override"
            | "readonly"
            | "eventProperty"
            | "experimental"
    )
}
