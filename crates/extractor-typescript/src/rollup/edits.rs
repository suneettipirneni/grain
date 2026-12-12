use std::collections::BTreeMap;

use anyhow::{Context, Result, ensure};
use serde::Deserialize;

use super::{CompilerOutput, Names, Template, trimming_comment};

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Deserialize)]
pub(crate) struct External {
    pub(super) specifier: String,
    pub(super) member: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Deserialize)]
pub(super) struct Span {
    start: usize,
    end: usize,
}

impl Span {
    pub(super) fn contains(self, inner: Self) -> bool {
        self.start <= inner.start && inner.end <= self.end
    }
}

#[derive(Deserialize)]
pub(super) struct Edit {
    #[serde(flatten)]
    pub(super) span: Span,
    pub(super) local: Option<usize>,
    pub(super) external: Option<External>,
    #[serde(default)]
    leading_space: bool,
}

pub(super) fn render_declaration(
    template: &Template,
    removes: &BTreeMap<Span, usize>,
    names: &Names,
    output: &CompilerOutput,
    omit_trimming_comments: bool,
) -> Result<String> {
    let mut edits: Vec<_> = removes.keys().map(|span| (*span, None)).collect();
    edits.extend(
        template
            .edits
            .iter()
            .filter(|edit| !removes.keys().any(|span| span.contains(edit.span)))
            .map(|edit| (edit.span, Some(edit))),
    );
    edits.sort_by_key(|(span, _)| *span);
    let mut declaration = String::new();
    let mut cursor = 0;
    for (span, edit) in edits {
        ensure!(span.start >= cursor, "overlapping declaration edits");
        declaration.push_str(
            template
                .source
                .get(cursor..span.start)
                .context("invalid declaration span")?,
        );
        if let Some(edit) = edit {
            if edit.leading_space {
                declaration.push(' ');
            }
            if let Some(local) = edit.local {
                declaration.push_str(names.local(output, local)?);
            } else if let Some(external) = &edit.external {
                declaration.push_str(&names.externals[external]);
            }
        } else if !omit_trimming_comments && let Some(index) = removes.get(&span) {
            declaration.push_str("\n  ");
            declaration.push_str(&trimming_comment(&output.nodes[*index].name));
        }
        cursor = span.end;
    }
    declaration.push_str(
        template
            .source
            .get(cursor..)
            .context("invalid declaration end")?,
    );
    Ok(format!(
        "{}{}{}",
        template.prefix,
        declaration.trim(),
        template.suffix
    ))
}
