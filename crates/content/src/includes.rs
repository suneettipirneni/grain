use crate::{SourceLine, relative_path, slash};
use anyhow::{Context, Result, ensure};
use pulldown_cmark::{Event, Parser, Tag};
use std::{
    collections::BTreeSet,
    fs,
    path::{Path, PathBuf},
};

#[derive(Default)]
pub(crate) struct Expanded {
    pub markdown: String,
    pub lines: Vec<SourceLine>,
    pub dependencies: BTreeSet<String>,
}

pub(crate) fn expand(root: &Path, path: &Path, text: &str, first_line: usize) -> Result<Expanded> {
    let mut result = Expanded::default();
    append(root, path, text, first_line, &mut Vec::new(), &mut result)?;
    Ok(result)
}

fn append(
    root: &Path,
    path: &Path,
    text: &str,
    first_line: usize,
    active: &mut Vec<PathBuf>,
    out: &mut Expanded,
) -> Result<()> {
    ensure!(
        active.len() < 32,
        "include depth exceeded at {}",
        path.display()
    );
    ensure!(
        !active.contains(&path.to_path_buf()),
        "include cycle: {} -> {}",
        active
            .iter()
            .map(|p| slash(p))
            .collect::<Vec<_>>()
            .join(" -> "),
        path.display()
    );
    active.push(path.to_owned());
    out.dependencies.insert(slash(path));
    let code: Vec<_> = Parser::new(text)
        .into_offset_iter()
        .filter_map(|(e, range)| matches!(e, Event::Start(Tag::CodeBlock(_))).then_some(range))
        .collect();
    let mut offset = 0;
    for (line, source) in text.split_inclusive('\n').enumerate() {
        let value = source.trim();
        if !code.iter().any(|r| r.contains(&offset)) && value.starts_with("<!-- grain:include ") {
            let target = value
                .strip_prefix("<!-- grain:include ")
                .and_then(|v| v.strip_suffix("-->"))
                .with_context(|| {
                    format!(
                        "{}:{}: malformed include",
                        path.display(),
                        first_line + line
                    )
                })?
                .trim();
            let target = relative_path(path, target)?;
            let absolute = root.join(&target).canonicalize().with_context(|| {
                format!(
                    "{}:{}: include {}",
                    path.display(),
                    first_line + line,
                    target.display()
                )
            })?;
            ensure!(
                absolute.starts_with(root),
                "include escapes content root: {}",
                target.display()
            );
            let content = fs::read_to_string(&absolute)?;
            append(root, &target, &content, 1, active, out)?;
            if !out.markdown.ends_with('\n') {
                out.markdown.push('\n');
            }
        } else {
            out.lines.push(SourceLine {
                offset: out.markdown.len(),
                path: slash(path),
                line: first_line + line,
            });
            out.markdown.push_str(source);
        }
        offset += source.len();
    }
    active.pop();
    Ok(())
}
