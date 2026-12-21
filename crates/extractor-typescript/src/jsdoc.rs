//! Source comments for declaration models. Only owned documentation crosses
//! the parser thread boundary. The source AST is released after each file.
use anyhow::{Context, Result};
use grain_model::{ApiModel, DocNode, DocSection, Documentation};
use serde_json::json;
use std::{collections::HashMap, fs, path::Path};
use tsrs_ast::{Kind as K, Node, SourceFile, SourceFileParseOptions};
use tsrs_core::{P, ScriptKind, arena::Region};

struct Comment {
    markdown: String,
    sections: Vec<DocSection>,
    file: String,
    line: usize,
}

#[derive(Default)]
pub struct SourceDocs {
    declarations: HashMap<String, Comment>,
    events: HashMap<String, Comment>,
}

impl SourceDocs {
    pub fn read(root: &Path) -> Result<Self> {
        let _time = grain_core::profile::phase("jsdoc.read");
        let mut docs = Self::default();
        docs.directory(root, root)?;
        Ok(docs)
    }
    fn directory(&mut self, root: &Path, dir: &Path) -> Result<()> {
        let mut items = fs::read_dir(dir)?.collect::<std::io::Result<Vec<_>>>()?;
        items.sort_by_cached_key(|item| item.file_name().to_string_lossy().to_lowercase());
        for item in items {
            let path = item.path();
            let kind = item.file_type()?;
            if kind.is_dir() {
                self.directory(root, &path)?;
            } else if kind.is_file()
                && matches!(
                    path.extension().and_then(|s| s.to_str()),
                    Some("js" | "cjs" | "mjs")
                )
            {
                let source = fs::read_to_string(&path)?;
                if !source.contains("/**") {
                    continue;
                }
                let name = path
                    .strip_prefix(root)?
                    .to_string_lossy()
                    .replace('\\', "/");
                let region = Region::new_scratch(256 * 1024);
                let _guard = region.enter();
                let file = tsrs_parser::parse_source_file(
                    SourceFileParseOptions {
                        file_name: format!("/{name}"),
                        ..Default::default()
                    },
                    &source,
                    ScriptKind::JS,
                );
                for &node in file.statements().nodes() {
                    self.visit(file, node, &name);
                }
                // File-level @event blocks can attach to the EOF token.
                self.visit(file, file.end_of_file_token, &name);
            }
        }
        Ok(())
    }
    fn visit(&mut self, file: P<SourceFile>, node: P<Node>, name: &str) {
        for &doc in node.jsdoc(Some(file.get())) {
            let markdown = comment(doc);
            if markdown.is_empty() {
                continue;
            }
            let tags = doc.as_jsdoc().tags.map(|t| t.nodes()).unwrap_or_default();
            let event = tags
                .iter()
                .find(|tag| tag.tag_name().text() == "event")
                .and_then(|&t| comment(t).split_whitespace().next().map(String::from));
            let (map, key) = if let Some(key) = event {
                (&mut self.events, key)
            } else if let Some(key) = declaration(node) {
                (&mut self.declarations, key)
            } else {
                continue;
            };
            let start = doc.pos().expect_source("source comment") as usize;
            let raw = &file.text()[start..doc.end().expect_source("source comment") as usize];
            let pos = (start + raw.len() - raw.trim_start().len()) as u32;
            let (line, _) =
                tsrs_scanner::get_ecma_line_and_utf16_character_of_position(&*file, pos);
            map.entry(key).or_insert_with(|| Comment {
                markdown,
                file: name.into(),
                line: line + 1,
                sections: tags
                    .iter()
                    .filter_map(|&t| {
                        let (kind, name) = match t.kind() {
                            K::JSDocParameterTag => {
                                ("param", t.name().map(tsrs_scanner::get_text_of_node))
                            }
                            K::JSDocReturnTag => ("returns", None),
                            _ if t.tag_name().text() == "example" => ("example", None),
                            _ => return None,
                        };
                        Some(DocSection {
                            kind: kind.into(),
                            name,
                            markdown: comment(t),
                        })
                    })
                    .collect(),
            });
        }
        node.for_each_child(&mut |child| {
            self.visit(file, child, name);
            false
        });
    }
    pub fn apply(self, model: &mut ApiModel, coordinate: &str) -> Result<()> {
        let package = model
            .packages
            .iter_mut()
            .find(|p| p.id.coordinate() == coordinate)
            .with_context(|| format!("unknown JSDoc package {coordinate}"))?;
        let mut emitters = HashMap::new();
        for symbol in &package.symbols {
            for edge in &symbol.relations {
                if edge.kind == "emits"
                    && let Some(id) = &edge.target.target
                {
                    emitters
                        .entry(id.clone())
                        .or_insert_with(Vec::new)
                        .push(symbol.path.join("."));
                }
            }
        }
        for symbol in &mut package.symbols {
            if !symbol.documentation.summary.is_empty() {
                continue;
            }
            let mut doc = None;
            if matches!(
                symbol.kind.as_str(),
                "class" | "constructor" | "method" | "property"
            ) {
                doc = self.declarations.get(&symbol.path.join("."));
            }
            if let Some(owners) = emitters.get(&symbol.id) {
                doc = owners
                    .iter()
                    .find_map(|owner| self.events.get(&format!("{owner}#{}", symbol.name)))
                    .or(doc);
            }
            if let Some(doc) = doc {
                doc.apply(&mut symbol.documentation);
                symbol.extensions.insert(
                    "jsdoc".into(),
                    json!({"source":{"file":doc.file,"line":doc.line}}),
                );
            }
        }
        Ok(())
    }
}

fn comment(node: P<Node>) -> String {
    node.comments()
        .iter()
        .map(|n| n.text())
        .collect::<String>()
        .trim()
        .into()
}

fn declaration(node: P<Node>) -> Option<String> {
    if node.kind() == K::ClassDeclaration {
        return node.name().map(|n| n.text().into());
    }
    let parent = node.parent().filter(|p| p.kind() == K::ClassDeclaration)?;
    let name = if node.kind() == K::Constructor {
        "constructor"
    } else {
        let name = node.name()?;
        if !matches!(
            name.kind(),
            K::Identifier | K::PrivateIdentifier | K::StringLiteral | K::NumericLiteral
        ) {
            return None;
        }
        name.text()
    };
    Some(format!("{}.{name}", parent.name()?.text()))
}

fn paragraphs(text: &str) -> Vec<DocNode> {
    text.split("\n\n")
        .filter(|p| !p.is_empty())
        .map(|p| DocNode {
            kind: "paragraph".into(),
            children: vec![DocNode {
                kind: "text".into(),
                text: Some(p.into()),
                ..Default::default()
            }],
            ..Default::default()
        })
        .collect()
}

impl Comment {
    fn apply(&self, docs: &mut Documentation) {
        docs.markdown = self.markdown.clone();
        docs.summary = self
            .markdown
            .split("\n\n")
            .next()
            .unwrap_or_default()
            .into();
        docs.sections = self.sections.clone();
        docs.content = paragraphs(&self.markdown);
        for section in &self.sections {
            let mut node = DocNode {
                kind: "section".into(),
                ..Default::default()
            };
            node.attributes.insert("role".into(), json!(section.kind));
            if let Some(name) = &section.name {
                node.attributes.insert("name".into(), json!(name));
            }
            node.children = if section.kind == "example" {
                vec![DocNode {
                    kind: "code-block".into(),
                    text: Some(section.markdown.clone()),
                    attributes: [("language".into(), json!("javascript"))].into(),
                    ..Default::default()
                }]
            } else {
                paragraphs(&section.markdown)
            };
            docs.content.push(node);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_method_sections_and_trailing_events() -> Result<()> {
        let dir = tempfile::tempdir()?;
        fs::write(
            dir.path().join("client.js"),
            r#"class Client {

  /** Send text.
   * @param {string} value The text.
   * @returns {boolean} Whether sent.
   * @example client.send("hi")
   */
  send(value) {}
}

/** Ready to send.
 * @event Client#ready
 */
"#,
        )?;
        let docs = SourceDocs::read(dir.path())?;
        let method = &docs.declarations["Client.send"];
        assert_eq!(method.file, "client.js");
        assert_eq!(method.line, 3);
        let mut result = Documentation::default();
        method.apply(&mut result);
        assert_eq!(result.summary, "Send text.");
        assert_eq!(result.sections[0].name.as_deref(), Some("value"));
        assert_eq!(result.sections[1].kind, "returns");
        assert_eq!(result.examples()[0].language, Some("javascript"));
        assert_eq!(docs.events["Client#ready"].markdown, "Ready to send.");
        Ok(())
    }
}
