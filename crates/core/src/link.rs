mod documentation;
mod exports;
mod index;
mod publication;
mod symbol_links;
mod wildcard;

use std::collections::{BTreeMap, BTreeSet};

use anyhow::{Result, ensure};
use grain_model::{
    ApiModel, DependencyGraph, Diagnostic, FORMAT_VERSION, PackageId, Reference, Severity, Source,
    SymbolId,
};

pub use publication::ReferenceResolver;
pub use symbol_links::SymbolLink;

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
pub struct LinkOptions {
    /// Suppress a diagnostic or change its severity.
    pub diagnostics: BTreeMap<String, Option<Severity>>,
    /// Packages in another ecosystem whose dependency scopes are visible to this origin.
    #[serde(with = "scope_pairs")]
    pub package_scopes: BTreeMap<PackageId, Vec<PackageId>>,
    /// Ordered overrides for the URLs displayed for symbol references.
    pub symbol_links: Vec<SymbolLink>,
}

use documentation::{apply_inheritance, resolve_doc};
use index::{Entry, Index};

pub fn link(
    model: &mut ApiModel,
    dependencies: &DependencyGraph,
    options: &LinkOptions,
) -> Result<()> {
    let _total = crate::profile::phase("link.total");
    let build_index = crate::profile::phase("link.index");
    ensure!(
        model.format_version == FORMAT_VERSION,
        "unsupported Grain model format {}",
        model.format_version
    );
    for rule in &options.symbol_links {
        rule.validate()?;
    }
    let mut index = Index::new(dependencies, options);
    let mut packages = BTreeSet::new();
    for package in &model.packages {
        ensure!(
            packages.insert(&package.id),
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
    drop(build_index);
    let exports = crate::profile::phase("link.exports");
    exports::resolve(model, &mut index)?;
    drop(exports);
    let references = crate::profile::phase("link.references");

    for package in &mut model.packages {
        package
            .diagnostics
            .retain(|item| !item.code.starts_with("grain-link-"));
        for symbol in &mut package.symbols {
            let subject = Subject {
                id: &symbol.id,
                source: symbol.source.as_ref(),
                options,
            };
            let exported = index.entries[&symbol.id].exported && !symbol.hidden;
            for reference in &mut symbol.signature.references {
                index.refresh(&package.id, reference);
                let _ = index.resolve(&package.id, &symbol.path, reference, false);
                index.apply_symbol_link(&package.id, &package.language, reference);
                if !exported {
                    continue;
                }
                if let Some(target) = reference
                    .target
                    .as_ref()
                    .and_then(|id| index.entries.get(id))
                {
                    if target.package == package.id
                        && !crate::is_generic_binding(&target.kind)
                        && (!target.exported || target.hidden)
                    {
                        subject.emit(
                            &mut package.diagnostics,
                            "forgotten-export",
                            format!(
                                "{} references unexported {}",
                                symbol.name,
                                reference_name(reference)
                            ),
                        );
                    } else if symbol.release > target.release {
                        subject.emit(
                            &mut package.diagnostics,
                            "incompatible-release",
                            format!(
                                "{} ({:?}) references {} ({:?})",
                                symbol.name,
                                symbol.release,
                                reference_name(reference),
                                target.release
                            ),
                        );
                    }
                }
            }
            for reference in symbol.signature.contextual_references_mut() {
                index.refresh(&package.id, reference);
                let _ = index.resolve(&package.id, &symbol.path, reference, false);
                index.apply_symbol_link(&package.id, &package.language, reference);
            }
            for relation in &mut symbol.relations {
                index.refresh(&package.id, &mut relation.target);
                let _ = index.resolve(&package.id, &symbol.path, &mut relation.target, false);
                index.apply_symbol_link(&package.id, &package.language, &mut relation.target);
            }
            resolve_doc(
                &index,
                &package.id,
                &package.language,
                &symbol.path,
                &mut symbol.documentation,
                exported.then_some(&subject),
                &mut package.diagnostics,
            );
            if !symbol.inherited_members.is_empty() || !symbol.events.is_empty() {
                let scope = symbol.path.clone();
                for reference in symbol.associated_references_mut() {
                    index.refresh(&package.id, reference);
                    let _ = index.resolve(&package.id, &scope, reference, false);
                    index.apply_symbol_link(&package.id, &package.language, reference);
                }
            }
        }
        for export in &mut package.exports {
            index.apply_symbol_link(&package.id, &package.language, &mut export.target);
            if let Some(docs) = &mut export.documentation {
                resolve_doc(
                    &index,
                    &package.id,
                    &package.language,
                    &export.path,
                    docs,
                    None,
                    &mut package.diagnostics,
                );
            }
        }
    }

    drop(references);
    let inheritance = crate::profile::phase("link.inheritance");
    apply_inheritance(model, options);
    drop(inheritance);
    let _sort = crate::profile::phase("link.sort");
    for package in &mut model.packages {
        package.diagnostics.sort_by(|a, b| {
            (&a.code, &a.symbol, &a.message).cmp(&(&b.code, &b.symbol, &b.message))
        });
        package.symbols.sort_by(|a, b| a.id.cmp(&b.id));
        package.exports.sort_by(|a, b| {
            (&a.entry_point, &a.path, &a.target, a.glob, a.generated).cmp(&(
                &b.entry_point,
                &b.path,
                &b.target,
                b.glob,
                b.generated,
            ))
        });
        package.exports.dedup_by(|a, b| {
            a.entry_point == b.entry_point
                && a.path == b.path
                && a.target == b.target
                && a.glob == b.glob
        });
    }
    model.packages.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(())
}

fn reference_name(reference: &Reference) -> String {
    let prefix = reference
        .package
        .as_ref()
        .map(|package| format!("{}#", package.name))
        .unwrap_or_default();
    format!("{prefix}{}", reference.path.join("::"))
}

struct Subject<'a> {
    id: &'a SymbolId,
    source: Option<&'a Source>,
    options: &'a LinkOptions,
}

impl Subject<'_> {
    fn emit(&self, into: &mut Vec<Diagnostic>, code: &str, message: String) {
        let code = format!("grain-link-{code}");
        if let Some(severity) = self
            .options
            .diagnostics
            .get(&code)
            .copied()
            .unwrap_or(Some(Severity::Warning))
        {
            into.push(Diagnostic {
                code,
                severity,
                message,
                symbol: Some(self.id.clone()),
                source: self.source.cloned(),
            });
        }
    }
}

mod scope_pairs {
    use super::*;
    use serde::{Deserialize, Deserializer, Serialize, Serializer};
    pub fn serialize<S: Serializer>(
        value: &BTreeMap<PackageId, Vec<PackageId>>,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        value.iter().collect::<Vec<_>>().serialize(serializer)
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<BTreeMap<PackageId, Vec<PackageId>>, D::Error> {
        Ok(
            Vec::<(PackageId, Vec<PackageId>)>::deserialize(deserializer)?
                .into_iter()
                .collect(),
        )
    }
}
