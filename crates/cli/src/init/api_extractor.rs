//! Import extraction inputs only. Keep the upstream publication and review jobs independent.
use anyhow::{Context, Result, ensure};
use serde::Deserialize;
use serde_json::Value;
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Compiler {
    tsconfig_file_path: Option<String>,
    override_tsconfig: Option<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Config {
    extends: Option<String>,
    project_folder: Option<String>,
    main_entry_point_file_path: Option<String>,
    bundled_packages: Option<Vec<String>>,
    #[serde(default)]
    compiler: Compiler,
    #[serde(default)]
    additional_entry_points: Vec<Value>,
}

// Non-token paths belong to the file that declared them, including inherited fields.
fn resolve(base: &Path, value: &str) -> Result<PathBuf> {
    let path = if let Some(suffix) = value.strip_prefix("<projectFolder>/") {
        PathBuf::from(suffix)
    } else {
        base.join(value)
    };
    ensure!(
        !value.is_empty() && !path.to_string_lossy().contains(['<', '>']),
        "unsupported API Extractor path {value:?}. Use a relative path or <projectFolder>/..."
    );
    Ok(path)
}

#[derive(serde::Serialize)]
pub(super) struct Inputs {
    pub entry: PathBuf,
    pub tsconfig: PathBuf,
    pub bundle: Vec<String>,
}

pub(super) fn input(path: &Path) -> Result<Inputs> {
    ensure!(
        Path::new("package.json").is_file(),
        "run graindoc init from the package containing package.json"
    );
    let source = path
        .canonicalize()
        .with_context(|| format!("locate {}", path.display()))?;
    let package = source
        .ancestors()
        .skip(1)
        .find(|dir| dir.join("package.json").is_file());
    ensure!(
        package == Some(fs::canonicalize(".")?.as_path()),
        "run graindoc init from the package containing {} so <projectFolder> resolves correctly",
        path.display()
    );
    let mut current = path.to_owned();
    let mut seen = HashSet::new();
    let (mut entry, mut tsconfig, mut bundle) = (None, None, None);
    loop {
        let canonical = current
            .canonicalize()
            .with_context(|| format!("locate {}", current.display()))?;
        ensure!(
            seen.len() < 64 && seen.insert(canonical),
            "cyclic or excessively deep API Extractor extends at {}",
            current.display()
        );
        let raw = fs::read_to_string(&current)?;
        let config: Config = jsonc_parser::parse_to_serde_value(&raw, &Default::default())
            .with_context(|| format!("parse {}", current.display()))?;
        let base = current.parent().context("invalid config path")?;
        ensure!(
            config.compiler.override_tsconfig.is_none(),
            "compiler.overrideTsconfig requires a separate tsconfig file before import"
        );
        ensure!(
            config.additional_entry_points.is_empty(),
            "map additionalEntryPoints to input.entry_points manually"
        );
        ensure!(
            config
                .project_folder
                .as_deref()
                .is_none_or(|s| s == "<lookup>"),
            "custom projectFolder requires manual configuration"
        );
        // Most specific config wins. An explicit empty array clears inherited bundles.
        if entry.is_none()
            && let Some(value) = config.main_entry_point_file_path
        {
            entry = Some(resolve(base, &value)?);
        }
        if tsconfig.is_none()
            && let Some(value) = config.compiler.tsconfig_file_path
        {
            tsconfig = Some(resolve(base, &value)?);
        }
        bundle = bundle.or(config.bundled_packages);
        let Some(parent) = config.extends else { break };
        ensure!(
            parent.starts_with("./") || parent.starts_with("../"),
            "only local relative extends paths are supported, found {parent:?}"
        );
        current = base.join(parent);
    }
    let entry = entry.context("missing mainEntryPointFilePath in API Extractor configuration")?;
    ensure!(
        [".d.ts", ".d.cts", ".d.mts"]
            .iter()
            .any(|suffix| entry.to_string_lossy().ends_with(suffix)),
        "mainEntryPointFilePath must name a declaration file"
    );
    eprintln!(
        "Imported TypeScript inputs only. Review message rules, doc parsers, reports and rollups separately."
    );
    Ok(Inputs {
        entry,
        tsconfig: tsconfig.unwrap_or_else(|| PathBuf::from("tsconfig.json")),
        bundle: bundle.unwrap_or_default(),
    })
}
