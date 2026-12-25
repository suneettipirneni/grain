//! Browser bindings for one in-memory declaration package.
#![cfg(target_os = "wasi")]

use napi::{Error, Result};
use napi_derive::napi;
use std::collections::BTreeMap;

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    name: String,
    version: String,
    #[serde(default)]
    entry: Option<String>,
    files: BTreeMap<String, String>,
}

#[derive(serde::Serialize)]
struct Output {
    model: grain_model::ApiModel,
    markdown: BTreeMap<String, String>,
}

fn linked_model(input: &str, diagnostics: bool) -> Result<grain_model::ApiModel> {
    let Input {
        name,
        version,
        entry,
        files,
    } = serde_json::from_str(input).map_err(|error| Error::from_reason(error.to_string()))?;
    let entry = entry.as_deref().unwrap_or("index.d.ts");
    // Checking a whole declaration tree can exhaust the browser stack.
    // Registry readers only need the linked declarations.
    let package = if diagnostics {
        grain_extractor_typescript::extract_virtual(&name, &version, entry, files)
    } else {
        grain_extractor_typescript::extract_virtual_reference(
            &name,
            &version,
            entry,
            files,
            BTreeMap::new(),
            false,
        )
    }
    .map_err(|error| Error::from_reason(format!("{error:#}")))?;
    let mut model = grain_core::model(vec![package]);
    grain_core::link(&mut model, &Default::default(), &Default::default())
        .map_err(|error| Error::from_reason(error.to_string()))?;
    Ok(model)
}

#[napi]
pub fn extract(input: String) -> Result<String> {
    let model = linked_model(&input, false)?;
    serde_json::to_string(&model).map_err(|error| Error::from_reason(error.to_string()))
}

#[napi]
pub fn generate(input: String) -> Result<String> {
    let model = linked_model(&input, true)?;
    let markdown = grain_core::render_markdown(&model, Default::default());
    serde_json::to_string(&Output { model, markdown })
        .map_err(|error| Error::from_reason(error.to_string()))
}

/// Expand the linked graph in WASI. The host performs the final syntax transform
/// with the same TypeScript parser used by the native CLI.
#[napi]
pub fn type_view(model: String, id: String) -> Result<String> {
    let model: grain_model::ApiModel =
        serde_json::from_str(&model).map_err(|error| Error::from_reason(error.to_string()))?;
    if model.format_version != grain_model::FORMAT_VERSION {
        return Err(Error::from_reason("Unsupported Grain format"));
    }
    let rows = grain_core::typescript_view_symbols(&model, &grain_model::SymbolId(id))
        .map_err(|error| Error::from_reason(error.to_string()))?;
    serde_json::to_string(&rows).map_err(|error| Error::from_reason(error.to_string()))
}
