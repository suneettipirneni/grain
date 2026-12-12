use anyhow::{Result, ensure};
use grain_model::{PackageId, PackageSelector, Reference, SymbolId, valid_link_url};
use serde::Deserialize;

use super::index::Index;

#[derive(Debug, Clone, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct SymbolLink {
    pub target: Option<SymbolId>,
    pub path: Option<Vec<String>>,
    pub package: Option<PackageSelector>,
    pub language: Option<String>,
    pub kind: Option<String>,
    pub url: String,
}

impl SymbolLink {
    pub(super) fn validate(&self) -> Result<()> {
        ensure!(
            self.target.as_ref().is_some_and(|id| !id.0.is_empty())
                || self.path.as_ref().is_some_and(|path| !path.is_empty()),
            "symbol link needs a target ID or nonempty path"
        );
        ensure!(
            valid_link_url(&self.url),
            "symbol link URL must be HTTP(S), a site-relative path, or an anchor"
        );
        Ok(())
    }

    fn matches(
        &self,
        origin: &PackageId,
        language: &str,
        reference: &Reference,
        index: &Index<'_>,
    ) -> bool {
        let resolved = reference
            .target
            .as_ref()
            .and_then(|id| index.entries.get(id));
        let kind = resolved
            .map(|entry| entry.kind.as_str())
            .or(reference.kind.as_deref());
        self.target
            .as_ref()
            .is_none_or(|id| reference.target.as_ref() == Some(id))
            && self
                .path
                .as_ref()
                .is_none_or(|path| &reference.path == path)
            && self.language.as_deref().is_none_or(|name| name == language)
            && self.kind.as_deref().is_none_or(|name| kind == Some(name))
            && self.package.as_ref().is_none_or(|selector| {
                let (ecosystem, name, version) = if let Some(entry) = resolved {
                    (
                        &entry.package.ecosystem,
                        entry.package.name.as_str(),
                        Some(entry.package.version.as_str()),
                    )
                } else if let Some(package) = &reference.package {
                    (
                        package.ecosystem.as_ref().unwrap_or(&origin.ecosystem),
                        package.name.as_str(),
                        package.version.as_deref(),
                    )
                } else {
                    (
                        &origin.ecosystem,
                        origin.name.as_str(),
                        Some(origin.version.as_str()),
                    )
                };
                selector
                    .ecosystem
                    .as_ref()
                    .is_none_or(|expected| expected == ecosystem)
                    && selector.name == name
                    && selector
                        .version
                        .as_deref()
                        .is_none_or(|expected| version == Some(expected))
            })
    }
}

impl Index<'_> {
    pub(super) fn apply_symbol_link(
        &self,
        package: &PackageId,
        language: &str,
        reference: &mut Reference,
    ) {
        if let Some(rule) = self
            .options
            .symbol_links
            .iter()
            .find(|rule| rule.matches(package, language, reference, self))
        {
            reference.link_url = Some(rule.url.clone());
        }
    }
}
