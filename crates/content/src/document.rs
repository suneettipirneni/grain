use crate::{includes, route, slash, slug};
use anyhow::{Context, Result, ensure};
use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
};
use walkdir::WalkDir;

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct Frontmatter {
    pub title: Option<String>,
    pub id: Option<String>,
    pub slug: Option<String>,
    pub description: Option<String>,
    pub order: i32,
    pub draft: bool,
    /// Package coordinate supplying the dependency scope for authored API references.
    pub package: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SourceLine {
    pub offset: usize,
    pub path: String,
    pub line: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct Heading {
    pub level: u8,
    pub id: String,
    pub text: String,
    pub offset: usize,
}

#[derive(Debug, Serialize)]
pub struct Document {
    pub source: PathBuf,
    pub id: String,
    pub route: String,
    pub title: String,
    pub meta: Frontmatter,
    pub markdown: String,
    pub lines: Vec<SourceLine>,
    pub headings: Vec<Heading>,
    pub text: String,
    pub dependencies: BTreeSet<String>,
}

impl Document {
    pub fn location(&self, offset: usize) -> SourceLine {
        self.lines
            .iter()
            .rev()
            .find(|line| line.offset <= offset)
            .cloned()
            .unwrap_or(SourceLine {
                offset: 0,
                path: slash(&self.source),
                line: 1,
            })
    }
}

pub fn markdown_options() -> Options {
    Options::ENABLE_TABLES
        | Options::ENABLE_FOOTNOTES
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_GFM
        | Options::ENABLE_HEADING_ATTRIBUTES
}

#[derive(Debug)]
pub struct Content {
    pub root: PathBuf,
    pub documents: Vec<Document>,
    pub assets: Vec<PathBuf>,
    pub sources: Vec<PathBuf>,
}

pub fn discover(root: &Path, drafts: bool) -> Result<Content> {
    discover_with_empty(root, drafts, false)
}

pub fn discover_with_empty(root: &Path, drafts: bool, allow_empty: bool) -> Result<Content> {
    let root = root
        .canonicalize()
        .with_context(|| format!("open content directory {}", root.display()))?;
    ensure!(root.is_dir(), "content must be a directory");
    let mut content = Content {
        root: root.clone(),
        documents: Vec::new(),
        assets: Vec::new(),
        sources: Vec::new(),
    };
    let mut routes = BTreeMap::new();
    let mut ids = BTreeMap::new();
    for entry in WalkDir::new(&root)
        .sort_by_file_name()
        .into_iter()
        .filter_entry(|e| e.depth() == 0 || !e.file_name().to_string_lossy().starts_with('.'))
    {
        let entry = entry?;
        ensure!(
            !entry.file_type().is_symlink(),
            "symlinks are not supported in content: {}",
            entry.path().display()
        );
        if !entry.file_type().is_file() {
            continue;
        }
        let relative = entry.path().strip_prefix(&root)?.to_path_buf();
        content.sources.push(relative.clone());
        if relative
            .components()
            .any(|p| p.as_os_str().to_string_lossy().starts_with('_'))
        {
            continue;
        }
        if relative.extension().is_some_and(|v| v == "md") {
            let document = read_document(&root, &relative)?;
            if document.meta.draft && !drafts {
                continue;
            }
            ensure!(
                !document.title.trim().is_empty(),
                "{}: title must not be empty",
                relative.display()
            );
            ensure!(
                !document.id.trim().is_empty(),
                "{}: id must not be empty",
                relative.display()
            );
            if let Some(previous) = routes.insert(document.route.clone(), relative.clone()) {
                anyhow::bail!(
                    "route collision {}: {} and {}",
                    document.route,
                    previous.display(),
                    relative.display()
                );
            }
            if let Some(previous) = ids.insert(document.id.clone(), relative.clone()) {
                anyhow::bail!(
                    "duplicate document id {}: {} and {}",
                    document.id,
                    previous.display(),
                    relative.display()
                );
            }
            content.documents.push(document);
        } else {
            content.assets.push(relative);
        }
    }
    ensure!(
        allow_empty || !content.documents.is_empty(),
        "no publishable Markdown pages in {}",
        root.display()
    );
    content
        .documents
        .sort_by(|a, b| (a.meta.order, &a.source).cmp(&(b.meta.order, &b.source)));
    Ok(content)
}

pub fn read_document(root: &Path, path: &Path) -> Result<Document> {
    let raw =
        fs::read_to_string(root.join(path)).with_context(|| format!("read {}", path.display()))?;
    let raw = raw.trim_start_matches('\u{feff}');
    let (meta, body, first_line) =
        frontmatter(raw).with_context(|| format!("{}: frontmatter", path.display()))?;
    let expanded = includes::expand(root, path, body, first_line)?;
    let mut headings = Vec::new();
    let mut current: Option<Heading> = None;
    let mut text = String::new();
    let mut seen = BTreeSet::new();
    for (event, range) in Parser::new_ext(&expanded.markdown, markdown_options()).into_offset_iter()
    {
        match event {
            Event::Start(Tag::Heading { level, id, .. }) => {
                current = Some(Heading {
                    level: level as u8,
                    id: id.map(|s| s.to_string()).unwrap_or_default(),
                    text: String::new(),
                    offset: range.start,
                })
            }
            Event::Text(s) | Event::Code(s) => {
                text.push_str(&s);
                text.push(' ');
                if let Some(h) = &mut current {
                    h.text.push_str(&s);
                }
            }
            Event::SoftBreak | Event::HardBreak => {
                if let Some(h) = &mut current {
                    h.text.push(' ');
                }
            }
            Event::End(TagEnd::Heading(_)) => {
                if let Some(mut h) = current.take() {
                    if h.id.is_empty() {
                        let base = slug(&h.text);
                        let base = if base.is_empty() {
                            "section".to_owned()
                        } else {
                            base
                        };
                        h.id = base.clone();
                        let mut suffix = 1;
                        while seen.contains(&h.id) {
                            h.id = format!("{base}-{suffix}");
                            suffix += 1;
                        }
                    }
                    ensure!(
                        !h.id.starts_with("_grain-")
                            && !h.id.contains(['#', '"', '<', '>', '\\'])
                            && !h.id.chars().any(char::is_whitespace),
                        "{}: invalid heading id (the _grain- prefix is reserved)",
                        path.display()
                    );
                    ensure!(
                        seen.insert(h.id.clone()),
                        "{}: duplicate heading id {}",
                        path.display(),
                        h.id
                    );
                    headings.push(h);
                }
            }
            _ => {}
        }
    }
    let title = meta
        .title
        .clone()
        .or_else(|| {
            headings
                .iter()
                .find(|h| h.level == 1)
                .map(|h| h.text.clone())
        })
        .unwrap_or_else(|| {
            path.file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .replace(['-', '_'], " ")
        });
    Ok(Document {
        source: path.to_owned(),
        id: meta
            .id
            .clone()
            .unwrap_or_else(|| format!("page:{}", slash(path))),
        route: route(path, meta.slug.as_deref())?,
        title,
        meta,
        markdown: expanded.markdown,
        lines: expanded.lines,
        headings,
        text,
        dependencies: expanded.dependencies,
    })
}

fn frontmatter(raw: &str) -> Result<(Frontmatter, &str, usize)> {
    let mut lines = raw.split_inclusive('\n');
    if lines.next().is_none_or(|s| s.trim_end() != "---") {
        return Ok((Frontmatter::default(), raw, 1));
    }
    let start = raw.find('\n').unwrap_or(raw.len()) + 1;
    let mut end = start;
    for (index, line) in lines.enumerate() {
        if line.trim_end() == "---" {
            let meta = if raw[start..end].trim().is_empty() {
                Frontmatter::default()
            } else {
                serde_yaml_ng::from_str(&raw[start..end])?
            };
            return Ok((meta, &raw[end + line.len()..], index + 3));
        }
        end += line.len();
    }
    anyhow::bail!("missing closing --- delimiter")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn authored_content_retains_comments_and_include_origins() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        fs::create_dir(root.join("_includes")).unwrap();
        fs::write(
            root.join("_includes/note.md"),
            "## Café\nSee [missing](other.md).\n",
        )
        .unwrap();
        fs::write(root.join("index.md"), "---\ntitle: Hello\n---\n# Hello\n@author stays prose\n<!-- grain:include _includes/note.md -->\n## Café\n").unwrap();
        let doc = read_document(&root, Path::new("index.md")).unwrap();
        assert!(doc.markdown.contains("@author stays prose"));
        assert_eq!(doc.headings[1].id, "café");
        assert_eq!(doc.headings[2].id, "café-1");
        assert_eq!(
            doc.location(doc.markdown.find("See").unwrap()).path,
            "_includes/note.md"
        );
        assert_eq!(doc.location(doc.markdown.find("See").unwrap()).line, 2);
        assert_eq!(discover(&root, false).unwrap().documents.len(), 1);
    }
    #[test]
    fn includes_and_routes_reject_cycles_and_collisions() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        fs::write(root.join("a.md"), "<!-- grain:include a.md -->").unwrap();
        assert!(
            discover(&root, false)
                .unwrap_err()
                .to_string()
                .contains("cycle")
        );
        fs::write(root.join("a.md"), "---\nslug: shared\n---\n# A").unwrap();
        fs::write(root.join("b.md"), "---\nslug: shared\n---\n# B").unwrap();
        assert!(discover(&root, false).is_err());
    }
}
