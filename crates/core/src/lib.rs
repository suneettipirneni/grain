//! Extractor interface, documentation parsing, linking, and API review.

mod bindings;
mod docs;
mod excerpt;
mod fragments;
mod link;
mod markdown;
mod messages;
pub mod profile;
mod report;
mod surface;
mod typescript;
mod universal_reference;

use std::path::PathBuf;

use grain_model::{ApiModel, FORMAT_VERSION, Package};

pub use bindings::{is_generic_binding, rust_builtin_lifetime};
pub use docs::{
    DocTag, ParsedDocs, parse_docs, parse_docs_for_language, parse_docs_with_known_links,
    parse_reference, public_markdown,
};
pub use excerpt::{parse_excerpt, symbols_in_excerpt};
pub use fragments::{write_fragments, write_local_fragments, write_registry_cache};
pub use link::{LinkOptions, ReferenceResolver, SymbolLink, link};
pub use markdown::render_markdown;
pub use messages::{MessageLevel, MessageRule, MessageSettings};
pub use report::{ReportOptions, render_report, review_report};
pub use surface::{trim, trim_owned};
pub use typescript::{DisplaySymbol, TypeView, typescript_signature, typescript_view_symbols};
pub use universal_reference::render_universal_reference;

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
pub struct ExtractionInputs {
    /// Complete local file/directory boundary supplied by built-in adapters.
    pub paths: Vec<PathBuf>,
    /// Protocol-1 extensions and inputs with undeclared effects are always rerun.
    pub uncacheable: Option<String>,
}

pub struct Extraction {
    pub package: Package,
    pub dependencies: grain_model::DependencyGraph,
    pub inputs: ExtractionInputs,
}

/// Drivers can be implemented independently of the linker or output formats.
pub trait Extractor {
    type Options;

    fn extract(&self, options: &Self::Options) -> anyhow::Result<Extraction>;
}

pub trait PackageResolver {
    type Options;

    fn resolve(&self, options: &Self::Options) -> anyhow::Result<grain_model::DependencyGraph>;
}

#[derive(Debug, Clone)]
pub struct ResolverProject {
    pub root: PathBuf,
    pub locked: bool,
    pub offline: bool,
}

pub fn model(packages: Vec<Package>) -> ApiModel {
    ApiModel {
        format_version: FORMAT_VERSION,
        packages,
    }
}
