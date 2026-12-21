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

#[napi]
pub fn generate(input: String) -> Result<String> {
    let Input {
        name,
        version,
        entry,
        files,
    } = serde_json::from_str(&input).map_err(|error| Error::from_reason(error.to_string()))?;
    let package = grain_extractor_typescript::extract_virtual(
        &name,
        &version,
        entry.as_deref().unwrap_or("index.d.ts"),
        files,
    )
    .map_err(|error| Error::from_reason(format!("{error:#}")))?;
    let mut model = grain_core::model(vec![package]);
    grain_core::link(&mut model, &Default::default(), &Default::default())
        .map_err(|error| Error::from_reason(error.to_string()))?;
    let markdown = grain_core::render_markdown(&model, Default::default());
    serde_json::to_string(&Output { model, markdown })
        .map_err(|error| Error::from_reason(error.to_string()))
}
