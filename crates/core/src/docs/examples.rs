use std::borrow::Cow;

use grain_model::DocNode;
use serde_json::json;

use super::{ParsedDocs, parse_docs_with_known_links};

/// Parse source-language example conventions before Markdown can turn prompts
/// into quotes or interpret code as documentation tags.
pub fn parse_docs_for_language(markdown: &str, language: &str, shortcuts: &[&str]) -> ParsedDocs {
    let markdown = if language == "python" {
        python_markdown(markdown)
    } else {
        Cow::Borrowed(markdown)
    };
    let mut parsed = parse_docs_with_known_links(&markdown, shortcuts);
    normalize_blocks(&mut parsed.documentation.content, language);
    parsed
}

fn normalize_blocks(nodes: &mut [DocNode], language: &str) {
    for node in nodes {
        if node.kind != "code-block" {
            normalize_blocks(&mut node.children, language);
            continue;
        }
        let info = node
            .attributes
            .get("language")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let first = info.split([',', ' ', '\t']).next().unwrap_or("");
        let lang = match (language, first) {
            (
                "rust",
                "" | "rust" | "rs" | "no_run" | "ignore" | "should_panic" | "compile_fail"
                | "edition2015" | "edition2018" | "edition2021" | "edition2024"
                | "standalone_crate",
            ) => "rust",
            ("rust", tag) if tag.starts_with("ignore-") => "rust",
            ("python", "" | "python3" | "py" | "pycon") => "python",
            (_, "") => language,
            _ => first,
        };
        if language == "rust"
            && lang == "rust"
            && node
                .children
                .iter()
                .any(|n| n.text.as_ref().is_some_and(|s| s.contains('#')))
        {
            let source: String = node
                .children
                .iter()
                .filter_map(|n| n.text.as_deref())
                .collect();
            let mut visible = String::with_capacity(source.len());
            for line in source.split_inclusive('\n') {
                let trimmed = line.trim_start();
                if trimmed.trim_end() == "#" || trimmed.starts_with("# ") {
                    continue;
                }
                if let Some(escaped) = trimmed.strip_prefix("##") {
                    visible.push_str(&line[..line.len() - trimmed.len()]);
                    visible.push('#');
                    visible.push_str(escaped);
                } else {
                    visible.push_str(line);
                }
            }
            node.text = Some(visible);
            node.children.clear();
        }
        if lang != info {
            let value = json!(lang);
            if let Some(original) = node.attributes.insert("language".into(), value)
                && original != ""
            {
                node.attributes.insert("info".into(), original);
            }
        }
    }
}

fn indent(line: &str) -> usize {
    line.len() - line.trim_start_matches([' ', '\t']).len()
}

fn directive(line: &str) -> Option<&str> {
    let (kind, lang) = line.strip_prefix(".. ")?.split_once("::")?;
    matches!(kind, "code-block" | "code" | "sourcecode" | "doctest").then_some(lang.trim())
}

fn fence(line: &str) -> Option<&str> {
    let marker = line.as_bytes().first()?;
    if !matches!(marker, b'`' | b'~') {
        return None;
    }
    let len = line.bytes().take_while(|c| c == marker).count();
    (len >= 3).then(|| &line[..len])
}

fn python_markdown(doc: &str) -> Cow<'_, str> {
    if !doc.contains(">>>") && !doc.contains("::") && !doc.contains("Example") {
        return Cow::Borrowed(doc);
    }
    let mut output = String::new();
    let mut lines: Vec<_> = doc.lines().collect();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();
        i += 1;
        if let Some(marker) = fence(trimmed) {
            let start = i - 1;
            while i < lines.len() {
                let end = lines[i].trim();
                i += 1;
                if end.starts_with(marker) && end.bytes().all(|c| c == marker.as_bytes()[0]) {
                    break;
                }
            }
            append_lines(&mut output, &lines[start..i], indent(line));
            continue;
        }
        if let Some((kind, version)) = line.strip_prefix(".. ").and_then(|s| s.split_once("::"))
            && let Some(label) = match kind {
                "versionadded" => Some("Added in version"),
                "versionchanged" => Some("Changed in version"),
                "deprecated" => Some("Deprecated since version"),
                "versionremoved" => Some("Removed in version"),
                _ => None,
            }
        {
            output.push_str(&format!("\n**{label} {}**\n\n", version.trim()));
            let start = i;
            while i < lines.len() && (lines[i].trim().is_empty() || indent(lines[i]) > 0) {
                i += 1;
            }
            let margin = lines[start..i]
                .iter()
                .filter(|s| !s.trim().is_empty())
                .map(|s| indent(s))
                .min()
                .unwrap_or(0);
            append_lines(&mut output, &lines[start..i], margin);
            output.push('\n');
            continue;
        }
        if matches!(line, "Examples" | "Example")
            && lines
                .get(i)
                .is_some_and(|s| s.starts_with("---") && s.trim_matches('-').is_empty())
        {
            i += 1;
            output.push_str("# Examples\n");
            continue;
        }
        let heading = matches!(line, "Example:" | "Examples:");
        let lang = directive(trimmed);
        let prompt = trimmed.starts_with(">>> ");
        let literal = trimmed.ends_with("::") && !trimmed.starts_with(".. ");
        if !(heading || lang.is_some() || prompt || literal) {
            output.push_str(line);
            output.push('\n');
            continue;
        }
        let original = i - 1;
        let mut start = if prompt { i - 1 } else { i };
        if prompt {
            while i < lines.len() && !lines[i].trim().is_empty() && indent(lines[i]) >= indent(line)
            {
                i += 1;
            }
        } else {
            while i < lines.len() && (lines[i].trim().is_empty() || indent(lines[i]) > indent(line))
            {
                i += 1;
            }
        }
        while start < i
            && (lines[start].trim().is_empty()
                || lang.is_some() && lines[start].trim_start().starts_with(':'))
        {
            start += 1;
        }
        if heading {
            output.push_str("# Examples\n");
        } else if start >= i {
            append_lines(&mut output, &lines[original..i], 0);
            continue;
        } else if literal && trimmed != "::" {
            output.push_str(&trimmed[..trimmed.len() - 1]);
            output.push('\n');
        }
        if start >= i {
            continue;
        }
        let mut end = i;
        while lines[end - 1].trim().is_empty() {
            end -= 1;
        }
        let body = &mut lines[start..end];
        let margin = body
            .iter()
            .filter(|l| !l.trim().is_empty())
            .map(|l| indent(l))
            .min()
            .unwrap_or(0);
        if heading
            && body.iter().any(|line| {
                let line = line.trim_start();
                line.starts_with(">>> ") || fence(line).is_some() || directive(line).is_some()
            })
        {
            // Keep captions and surrounding prose. Parse each snippet separately.
            for line in body {
                *line = &line[margin.min(indent(line))..];
            }
            i = start;
            continue;
        }
        let language = lang
            .filter(|s| {
                !s.is_empty()
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"-_+#".contains(&b))
            })
            .unwrap_or("python");
        let width = body
            .iter()
            .filter_map(|l| fence(l.trim_start()))
            .map(str::len)
            .max()
            .unwrap_or(2);
        let marker = "`".repeat(width + 1);
        output.push_str(&marker);
        output.push_str(language);
        output.push('\n');
        append_lines(&mut output, body, margin);
        output.push_str(&marker);
        output.push_str("\n\n");
    }
    Cow::Owned(output)
}

fn append_lines(output: &mut String, lines: &[&str], margin: usize) {
    for line in lines {
        output.push_str(&line[margin.min(indent(line))..]);
        output.push('\n');
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::parse_docs;

    #[test]
    fn jsdoc_retains_caption_and_literal_source_and_preserves_tsdoc_fences() {
        let docs = parse_docs(
            "Add.\n@example <caption>With a `number`</caption>\nconst r = add(1, 2);\n\n// => 3\n@example\nTyped:\n```ts\nconst n: number = add(1, 2);\n```\n@returns Sum."
        ).documentation;
        assert_eq!(docs.content[1].children[0].kind, "paragraph");
        assert_eq!(docs.content[1].children[0].children[1].kind, "code");
        let examples = docs.examples();
        assert_eq!(examples.len(), 2);
        assert_eq!(examples[0].language, Some("js"));
        assert_eq!(examples[0].code, "const r = add(1, 2);\n\n// => 3");
        assert_eq!(examples[1].language, Some("ts"));
        assert_eq!(examples[1].code, "const n: number = add(1, 2);\n");
        assert_eq!(docs.content[3].attributes["role"], "returns");
    }

    #[test]
    fn rustdoc_ignores_setup_and_respects_explicit_non_rust() {
        let source = "See [Widget].\n\n# Examples\n```edition2021,no_run\n# use x::Widget;\n#\n##[derive(Debug)]\nstruct X;\n```\n\n```\nWidget::new();\n```\n```sh\n# run\napp\n```";
        let docs = parse_docs_for_language(source, "rust", &["Widget"]).documentation;
        assert_eq!(docs.links[0].label, "Widget");
        assert_eq!(docs.markdown, source);
        assert_eq!(
            docs.content[1].children[0].attributes["info"],
            "edition2021,no_run"
        );
        let blocks = docs.examples();
        assert_eq!(blocks.len(), 3);
        assert_eq!(blocks[0].language, Some("rust"));
        assert_eq!(blocks[0].code, "#[derive(Debug)]\nstruct X;\n");
        assert_eq!(blocks[1].language, Some("rust"));
        assert_eq!(blocks[2].language, Some("sh"));
        assert_eq!(blocks[2].code, "# run\napp\n");
    }

    #[test]
    fn python_examples_keep_transcripts_and_directives_literal() {
        let doc = "Find.\n\nExamples:\n    >>> find(2)\n    4\n\n    >>> find(3)\n    9\n\n.. code-block:: python\n    :linenos:\n\n    @staticmethod\n    def ok():\n        return True\n\nUsage::\n\n  print(ok())\n\nExamples\n--------\n>>> find(5)\n25\n\nMore.";
        let parsed = parse_docs_for_language(doc, "python", &[]);
        assert!(parsed.tags.is_empty());
        let blocks = parsed.documentation.examples();
        assert_eq!(blocks.len(), 5);
        assert!(blocks.iter().all(|b| b.language == Some("python")));
        assert_eq!(blocks[0].code, ">>> find(2)\n4\n");
        assert_eq!(blocks[1].code, ">>> find(3)\n9\n");
        assert_eq!(
            blocks[2].code,
            "@staticmethod\ndef ok():\n    return True\n"
        );
        assert_eq!(blocks[3].code, "print(ok())\n");
        assert_eq!(blocks[4].code, ">>> find(5)\n25\n");
    }

    #[test]
    fn python_does_not_double_wrap_fences_or_publish_private_blocks() {
        let doc = "Example:\n    ```py\n    >>> foo()\n    42\n    ```\n\n@privateRemarks\n```python\nprivate()\n```";
        let docs = parse_docs_for_language(doc, "python", &[]).documentation;
        let blocks = docs.examples();
        assert_eq!(blocks.len(), 1);
        assert_eq!(blocks[0].code, ">>> foo()\n42\n");
    }
}
