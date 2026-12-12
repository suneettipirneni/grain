use std::ops::Range;

use grain_model::Documentation;
use pulldown_cmark::{Event, Parser, Tag};

pub(super) fn private_ranges(markdown: &str) -> Vec<Range<usize>> {
    if !markdown.contains("@privateRemarks") {
        return Vec::new();
    }
    let code: Vec<_> = Parser::new(markdown)
        .into_offset_iter()
        .filter_map(|(event, range)| {
            matches!(event, Event::Start(Tag::CodeBlock(_))).then_some(range)
        })
        .collect();
    let mut private = Vec::new();
    let mut start = None;
    let mut offset = 0;
    for line in markdown.split_inclusive('\n') {
        let trimmed = line.trim_start();
        let leading = offset + line.len() - trimmed.len();
        if !code.iter().any(|range| range.contains(&leading))
            && let Some(tag) = trimmed
                .strip_prefix('@')
                .and_then(|value| value.split_whitespace().next())
            && tag.starts_with(|character: char| character.is_ascii_alphabetic())
            && tag
                .chars()
                .all(|character| character.is_ascii_alphanumeric())
        {
            if let Some(begin) = start.take() {
                private.push(begin..offset);
            }
            if tag == "privateRemarks" {
                start = Some(offset);
            }
        }
        offset += line.len();
    }
    if let Some(begin) = start {
        private.push(begin..markdown.len());
    }
    private
}

pub fn public_markdown(markdown: &str) -> String {
    let mut visible = String::new();
    let mut cursor = 0;
    for range in private_ranges(markdown) {
        visible.push_str(&markdown[cursor..range.start]);
        cursor = range.end;
    }
    visible.push_str(&markdown[cursor..]);
    visible.trim_end().to_owned()
}

pub(crate) fn publish(docs: &mut Documentation) {
    if docs.markdown.contains("@privateRemarks") {
        docs.markdown = public_markdown(&docs.markdown);
    } else {
        docs.markdown.truncate(docs.markdown.trim_end().len());
    }
    docs.sections
        .retain(|section| section.kind != "privateRemarks");
    docs.links.retain(|link| !link.private);
}
