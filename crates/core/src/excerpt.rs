//! Lexical paths in authored code. Compiler-provided signature spans take precedence.
use grain_model::{Reference, SymbolId, TypeExpression, TypeReference};
use std::collections::HashSet;

fn identifier_end(s: &str) -> usize {
    let mut chars = s.char_indices();
    let Some((_, first)) = chars.next() else {
        return 0;
    };
    if !matches!(first, '_' | '$') && !unicode_ident::is_xid_start(first) {
        return 0;
    }
    chars
        .find(|(_, c)| *c != '$' && !unicode_ident::is_xid_continue(*c))
        .map_or(s.len(), |(i, _)| i)
}

fn quoted_len(text: &str, delimiter: &str) -> usize {
    let mut cursor = delimiter.len();
    while cursor < text.len() {
        let tail = &text[cursor..];
        if tail.starts_with(delimiter) {
            return cursor + delimiter.len();
        }
        let ch = tail.chars().next().unwrap();
        cursor += ch.len_utf8();
        if ch == '\\' {
            cursor += text[cursor..].chars().next().map_or(0, char::len_utf8);
        }
    }
    cursor
}

fn block_comment_len(text: &str, nested: bool) -> usize {
    let mut depth = 1;
    let mut i = 2;
    while i < text.len() {
        let tail = &text.as_bytes()[i..];
        if tail.starts_with(b"*/") {
            depth -= 1;
            i += 2;
            if depth == 0 {
                break;
            }
        } else if nested && tail.starts_with(b"/*") {
            depth += 1;
            i += 2;
        } else {
            i += 1;
        }
    }
    i
}

fn skip(text: &str, rust: bool, python: bool) -> usize {
    if (python && text.starts_with('#')) || (!python && text.starts_with("//")) {
        return text.find('\n').unwrap_or(text.len());
    }
    if !python && text.starts_with("/*") {
        return block_comment_len(text, rust);
    }
    if rust && let Some(after_r) = text.strip_prefix('r') {
        let hashes = after_r.bytes().take_while(|b| *b == b'#').count();
        if let Some(body) = after_r[hashes..].strip_prefix('"') {
            let close = format!("\"{}", &after_r[..hashes]);
            return body
                .find(&close)
                .map_or(text.len(), |i| 2 + hashes + i + close.len());
        }
    }
    let first = text.as_bytes()[0];
    if matches!(first, b'"' | b'\'' | b'`') {
        if rust && first == b'\'' && !text.starts_with("'\\") {
            let end = text[1..].chars().next().map_or(1, |ch| 1 + ch.len_utf8());
            if !text[end..].starts_with('\'') {
                return 1 + identifier_end(&text[1..]);
            }
        }
        let width = if python && text.as_bytes().get(..3) == Some(&[first; 3]) {
            3
        } else {
            1
        };
        return quoted_len(text, &text[..width]);
    }
    0
}

/// Return lexical path candidates with half-open UTF-8 byte spans.
/// This does not infer variable types, import aliases, or overloads.
pub fn parse_excerpt(text: &str, language: &str) -> TypeExpression {
    let lang = language.to_ascii_lowercase();
    let rust = matches!(lang.as_str(), "rust" | "rs");
    let python = matches!(lang.as_str(), "python" | "py" | "pyi");
    let mut references = Vec::new();
    let mut offset = 0;
    while offset < text.len() {
        let tail = &text[offset..];
        let skipped = skip(tail, rust, python);
        if skipped > 0 {
            offset += skipped;
            continue;
        }
        let mut end = identifier_end(tail);
        if end == 0 {
            offset += tail.chars().next().unwrap().len_utf8();
            continue;
        }
        let mut path = vec![tail[..end].to_owned()];
        loop {
            let rest = &tail[end..];
            let Some(next) = rest.strip_prefix("::").or_else(|| rest.strip_prefix('.')) else {
                break;
            };
            let len = identifier_end(next);
            if len == 0 {
                break;
            }
            path.push(next[..len].to_owned());
            end += rest.len() - next.len() + len;
        }
        references.push(TypeReference {
            spelling: tail[..end].into(),
            span: Some([offset, offset + end]),
            reference: Reference {
                path,
                ..Default::default()
            },
        });
        offset += end;
    }
    TypeExpression {
        text: text.into(),
        references,
    }
}

/// Unique linked symbol IDs in first-occurrence order.
pub fn symbols_in_excerpt(excerpt: &TypeExpression) -> impl Iterator<Item = &SymbolId> {
    let mut seen = HashSet::new();
    excerpt
        .references
        .iter()
        .filter_map(|r| r.reference.target.as_ref())
        .filter(move |id| seen.insert(*id))
}
