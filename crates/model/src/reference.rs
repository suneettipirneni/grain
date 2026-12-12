use serde::{Deserialize, Serialize};

use crate::{EntryPoint, PackageSelector, SymbolId};

#[derive(Debug, Clone, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Reference {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub package: Option<PackageSelector>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub entry_point: Option<EntryPoint>,
    #[serde(
        default,
        skip_serializing_if = "Vec::is_empty",
        deserialize_with = "crate::collections::compact_vec"
    )]
    pub path: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overload: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<SymbolId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// A configured presentation URL. The declaration target remains available to crawlers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link_url: Option<String>,
    /// Compiler-resolved references and package selectors use absolute paths.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub absolute: bool,
}

/// A link override can point to external documentation or a route on the current site.
pub fn valid_link_url(url: &str) -> bool {
    if url.is_empty()
        || url
            .chars()
            .any(|ch| ch.is_control() || ch.is_whitespace() || ch == '\\')
    {
        return false;
    }
    if url.starts_with('/') {
        return !url.starts_with("//");
    }
    if let Some(anchor) = url.strip_prefix('#') {
        return !anchor.is_empty();
    }
    url.split_once("://").is_some_and(|(scheme, rest)| {
        (scheme.eq_ignore_ascii_case("https") || scheme.eq_ignore_ascii_case("http"))
            && !rest.is_empty()
            && !rest.starts_with(['/', '?', '#'])
    })
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Documentation {
    pub markdown: String,
    pub summary: String,
    /// Parsed public document blocks, in display order.
    #[serde(
        default,
        skip_serializing_if = "Vec::is_empty",
        deserialize_with = "crate::collections::compact_vec"
    )]
    pub content: Vec<DocNode>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub modifiers: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sections: Vec<DocSection>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub links: Vec<DocLink>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inherit: Option<Reference>,
    /// Original text saved when inherited documentation is applied.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub authored: Option<Box<Documentation>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DocNode {
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Vec::is_empty",
        deserialize_with = "crate::collections::compact_vec"
    )]
    pub children: Vec<DocNode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reference: Option<Reference>,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub attributes: std::collections::BTreeMap<String, serde_json::Value>,
}

impl DocNode {
    pub fn visit_references_mut(&mut self, visit: &mut impl FnMut(&mut Reference)) {
        if let Some(reference) = &mut self.reference {
            visit(reference);
        }
        for child in &mut self.children {
            child.visit_references_mut(visit);
        }
    }
}

/// A public block of example code, in display order. Source is borrowed
/// whenever the parser emitted a single text run.
#[derive(Debug, PartialEq, Eq)]
pub struct DocExample<'a> {
    pub language: Option<&'a str>,
    pub code: std::borrow::Cow<'a, str>,
}

impl Documentation {
    /// Includes standalone fences as well as named example sections.
    pub fn examples(&self) -> Vec<DocExample<'_>> {
        fn collect<'a>(nodes: &'a [DocNode], result: &mut Vec<DocExample<'a>>) {
            for node in nodes {
                if node.kind == "code-block" {
                    let code = match (&node.text, node.children.as_slice()) {
                        (Some(source), []) => source.as_str().into(),
                        (None, [run]) => run.text.as_deref().unwrap_or_default().into(),
                        _ => std::borrow::Cow::Owned(
                            node.text
                                .iter()
                                .chain(node.children.iter().filter_map(|n| n.text.as_ref()))
                                .map(String::as_str)
                                .collect(),
                        ),
                    };
                    result.push(DocExample {
                        language: node
                            .attributes
                            .get("language")
                            .and_then(|l| l.as_str())
                            .filter(|s| !s.is_empty()),
                        code,
                    });
                } else {
                    collect(&node.children, result);
                }
            }
        }
        let mut result = Vec::new();
        collect(&self.content, &mut result);
        result
    }

    pub fn restore_authored(&mut self) {
        if let Some(authored) = self.authored.take() {
            *self = *authored;
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DocSection {
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub markdown: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DocLink {
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub private: bool,
    pub label: String,
    pub reference: Reference,
}
