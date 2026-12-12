use super::{
    LinkOptions,
    index::{Entry, Index},
};
use anyhow::{Result, ensure};
use grain_model::{ApiModel, DependencyGraph, FORMAT_VERSION, PackageId, Reference};
use std::collections::BTreeMap;

/// Reuses the linker's dependency and export selection for authored publication references.
/// Construct this after `link`; wildcard exports must already have been expanded.
pub struct ReferenceResolver<'a> {
    index: Index<'a>,
    languages: BTreeMap<PackageId, String>,
}

impl<'a> ReferenceResolver<'a> {
    pub fn new(
        model: &ApiModel,
        graph: &'a DependencyGraph,
        options: &'a LinkOptions,
    ) -> Result<Self> {
        ensure!(
            model.format_version == FORMAT_VERSION,
            "unsupported Grain model format {}",
            model.format_version
        );
        for rule in &options.symbol_links {
            rule.validate()?;
        }
        let mut index = Index::new(graph, options);
        let mut languages = BTreeMap::new();
        for package in &model.packages {
            ensure!(
                languages
                    .insert(package.id.clone(), package.language.clone())
                    .is_none(),
                "duplicate package {}",
                package.id.coordinate()
            );
            for symbol in &package.symbols {
                let entry = Entry {
                    package: package.id.clone(),
                    kind: symbol.kind.clone(),
                    overload: symbol.overload,
                    release: symbol.release,
                    hidden: symbol.hidden,
                    exported: false,
                };
                ensure!(
                    index.entries.insert(symbol.id.clone(), entry).is_none(),
                    "duplicate symbol {}",
                    symbol.id.0
                );
                index
                    .declarations
                    .entry((package.id.clone(), symbol.path.clone()))
                    .or_default()
                    .insert(symbol.id.clone());
            }
        }
        for package in &model.packages {
            for export in package.exports.iter().filter(|e| !e.glob) {
                if let Some(id) = &export.target.target {
                    if let Some(entry) = index.entries.get_mut(id) {
                        entry.exported = true;
                    }
                    index
                        .exports
                        .entry((
                            package.id.clone(),
                            export.path.clone(),
                            export.entry_point.clone(),
                        ))
                        .or_default()
                        .insert(id.clone());
                }
            }
        }
        Ok(Self { index, languages })
    }

    /// Resolve names in an authored example against this package and scope.
    /// Unknown and ambiguous names are left out of the returned links.
    pub fn resolve_excerpt(
        &self,
        origin: &PackageId,
        scope: &[String],
        text: &str,
    ) -> grain_model::TypeExpression {
        let language = self.languages.get(origin).map(String::as_str).unwrap_or("");
        let mut excerpt = crate::parse_excerpt(text, language);
        excerpt.references.retain_mut(|token| {
            if language == "rust" && token.spelling.starts_with("crate::") {
                token.reference.path.remove(0);
                token.reference.absolute = true;
            }
            self.resolve(origin, scope, &mut token.reference).is_ok()
        });
        excerpt
    }

    pub fn resolve(
        &self,
        origin: &PackageId,
        scope: &[String],
        reference: &mut Reference,
    ) -> Result<()> {
        self.index.refresh(origin, reference);
        let result = self.index.resolve(origin, scope, reference, true);
        self.index.apply_symbol_link(
            origin,
            self.languages.get(origin).map(String::as_str).unwrap_or(""),
            reference,
        );
        if reference.link_url.is_some() {
            Ok(())
        } else {
            result.map_err(|e| anyhow::anyhow!(e.description()))
        }
    }
}
