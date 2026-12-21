use crate::{
    TypeScriptOptions,
    convert::{self, tsrs},
};
use anyhow::{Result, ensure};
use std::{collections::BTreeMap, path::Path};

/// Extract a single npm package using only the supplied virtual declarations.
pub fn extract_virtual(
    name: &str,
    version: &str,
    entry: &str,
    files: BTreeMap<String, String>,
) -> Result<grain_model::Package> {
    ensure!(
        files.contains_key(entry),
        "missing declaration entry {entry}"
    );
    let mut sources = BTreeMap::new();
    for (path, text) in files {
        ensure!(
            !path.contains(['\\', ':', '\0'])
                && path.split('/').all(|part| !matches!(part, "" | "." | ".."))
                && crate::manifest::is_declaration(Path::new(&path)),
            "expected a relative declaration path, got {path}"
        );
        sources.insert(format!("/package/{path}"), text);
    }
    let manifest = "/package/package.json";
    sources.insert(
        manifest.into(),
        serde_json::json!({"name": name, "version": version, "types": entry}).to_string(),
    );
    let options = TypeScriptOptions {
        manifest: manifest.into(),
        entry: Some(Path::new("/package").join(entry)),
        tsconfig: None,
        typescript: None,
        bundle: vec![],
        entry_points: vec![],
    };
    let (id, output) =
        tsrs::compile_with_inputs(&options, None, &[], false, &tsrs::Inputs::memory(sources))?;
    Ok(convert::convert(id, output))
}
