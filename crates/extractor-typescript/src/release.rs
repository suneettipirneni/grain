use std::collections::{BTreeMap, BTreeSet};

use grain_core::{ParsedDocs, parse_docs};
use grain_model::{Diagnostic, Release, Severity, SymbolId};

use crate::convert::{CompilerOutput, CompilerReference, Node};

pub(super) struct ReleasePlan {
    pub(super) effective: Vec<Release>,
    exported: BTreeSet<usize>,
    explicit: Vec<Option<Release>>,
    grouped: BTreeMap<usize, BTreeSet<Release>>,
    overload_only: BTreeSet<usize>,
    parent_release: Vec<Option<Release>>,
}

impl ReleasePlan {
    pub(super) fn from(output: &CompilerOutput) -> Self {
        let explicit: Vec<_> = output
            .nodes
            .iter()
            .map(|node| parse_docs(&node.markdown).releases.first().copied())
            .collect();
        let mut grouped = BTreeMap::<usize, BTreeSet<Release>>::new();
        let mut grouped_kinds = BTreeMap::<(usize, &str), BTreeSet<Release>>::new();
        let mut categories = BTreeMap::<usize, bool>::new();
        for (node, release) in output.nodes.iter().zip(&explicit) {
            if let Some(binding) = node.binding {
                let can_overload =
                    matches!(node.kind.as_str(), "function" | "method" | "constructor");
                *categories.entry(binding).or_insert(true) &= can_overload;
                if let Some(release) = release {
                    grouped.entry(binding).or_default().insert(*release);
                    grouped_kinds
                        .entry((binding, &node.kind))
                        .or_default()
                        .insert(*release);
                }
            }
        }
        let overload_only = categories
            .into_iter()
            .filter_map(|(binding, can_overload)| can_overload.then_some(binding))
            .collect();
        let inherited = |index: usize| {
            let node = &output.nodes[index];
            explicit[index].or_else(|| {
                node.binding
                    .and_then(|binding| grouped_kinds.get(&(binding, node.kind.as_str())))
                    .and_then(|group| group.first().copied())
            })
        };
        let mut parent_release = Vec::with_capacity(output.nodes.len());
        let mut effective = Vec::with_capacity(output.nodes.len());
        for (index, node) in output.nodes.iter().enumerate() {
            let mut parent = node.parent;
            let mut inherited_release: Option<Release> = None;
            while let Some(index) = parent {
                if let Some(release) = inherited(index) {
                    inherited_release =
                        Some(inherited_release.map_or(release, |ancestor| release.min(ancestor)));
                }
                parent = output.nodes[index].parent;
            }
            effective.push(
                inherited(index)
                    .unwrap_or_default()
                    .min(inherited_release.unwrap_or_default()),
            );
            parent_release.push(inherited_release);
        }
        let exported = output
            .exports
            .iter()
            .filter_map(|export| match export.reference {
                CompilerReference::Local { local } => Some(local),
                _ => None,
            })
            .collect();
        Self {
            effective,
            exported,
            explicit,
            grouped,
            overload_only,
            parent_release,
        }
    }

    pub(super) fn check(
        &self,
        index: usize,
        node: &Node,
        docs: &ParsedDocs,
        id: &SymbolId,
        diagnostics: &mut Vec<Diagnostic>,
    ) {
        let mut emit = |code: &str, reason: &str| {
            diagnostics.push(Diagnostic {
                code: format!("grain-ts-{code}"),
                severity: Severity::Warning,
                message: format!("{} {reason}", node.name),
                symbol: Some(id.clone()),
                source: Some(node.source.clone()),
            })
        };
        if docs
            .documentation
            .modifiers
            .iter()
            .any(|tag| tag == "packageDocumentation")
        {
            emit(
                "misplaced-package-tag",
                "has @packageDocumentation outside the top of the entry point",
            );
        }
        if !self.exported.contains(&index) {
            return;
        }
        let group = node.binding.and_then(|binding| self.grouped.get(&binding));
        if docs.releases.len() > 1 {
            emit("extra-release-tag", "has multiple release tags");
        }
        if self.explicit[index].is_none() && node.parent.is_none() && group.is_none() {
            emit("missing-release-tag", "has no release tag");
        }
        if let Some(group) = group.filter(|group| group.len() > 1) {
            if node
                .binding
                .is_some_and(|binding| self.overload_only.contains(&binding))
            {
                if group.contains(&Release::Internal) {
                    emit(
                        "internal-mixed-release-tag",
                        "mixes an internal overload with a broader release",
                    );
                }
            } else {
                emit(
                    "different-release-tags",
                    "has conflicting release tags across declarations",
                );
            }
        }
        if docs
            .documentation
            .modifiers
            .iter()
            .any(|tag| tag == "preapproved")
            && (self.effective[index] != Release::Internal
                || !matches!(
                    node.kind.as_str(),
                    "class" | "enum" | "interface" | "namespace"
                ))
        {
            emit(
                "invalid-preapproved",
                "can use @preapproved only on an internal class, enum, interface, or namespace",
            );
        }
        if let Some(explicit) = self.explicit[index] {
            if self.parent_release[index].is_some_and(|parent| parent < explicit) {
                emit(
                    "incompatible-release-tag",
                    "is marked with a broader release than its container",
                );
            }
            if explicit == Release::Internal
                && !node.name.starts_with('_')
                && self.parent_release[index] != Some(Release::Internal)
            {
                emit(
                    "internal-missing-underscore",
                    "has an explicit @internal tag and needs an underscore prefix",
                );
            }
        }
    }

    pub(super) fn check_package(
        &self,
        markdown: &str,
        entry: &SymbolId,
        diagnostics: &mut Vec<Diagnostic>,
    ) {
        if !parse_docs(markdown).releases.is_empty() {
            diagnostics.push(Diagnostic {
                code: "grain-ts-package-release-tag".to_owned(),
                severity: Severity::Warning,
                message: "The package documentation has a release tag".to_owned(),
                symbol: Some(entry.clone()),
                source: None,
            });
        }
    }
}
