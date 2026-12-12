use std::{fs, path::Path};

use anyhow::{Context, Result, ensure};
use grain_core::{Extraction, Extractor};
use grain_extractor_rust::{RustExtractor, RustOptions};
use grain_resolver::{CargoOptions, CargoResolver};

use super::{RustRegistryOptions, RustSpec};

pub(super) fn build(options: &RustRegistryOptions, spec: &RustSpec) -> Result<Extraction> {
    // Cargo resolves and authenticates the source archive. Copy the unpacked
    // result so generating docs never writes into Cargo's package cache.
    let dir = tempfile::tempdir()?;
    let workspace = dir.path().join("resolve");
    fs::create_dir(&workspace)?;
    let seed = workspace.join("Cargo.toml");
    let version = spec
        .version
        .as_ref()
        .map_or_else(|| "*".to_owned(), |version| format!("={version}"));
    fs::write(
        &seed,
        format!(
            "[package]\nname = \"grain-registry-input\"\nversion = \"0.0.0\"\nedition = \"2024\"\n\
         [lib]\npath = \"lib.rs\"\n\
         [dependencies]\ngrain-input = {{ package = \"{}\", version = \"{version}\" }}\n\
         [workspace]\n",
            spec.name
        ),
    )?;
    fs::write(workspace.join("lib.rs"), "")?;
    let mut cargo = CargoOptions {
        manifest: seed,
        toolchain: Some(options.build_toolchain.clone()),
        offline: options.offline,
        target: options.target.clone(),
        ..CargoOptions::default()
    };
    let metadata = CargoResolver::query(&cargo).context("resolve the published crate")?;
    let package = metadata
        .root_dependency("grain_input")
        .context("find the requested crate in Cargo's resolution")?;
    let source = package
        .manifest_path
        .parent()
        .context("published crate has no source directory")?;
    let copy = dir.path().join("crate");
    copy_source(source, &copy)?;
    cargo.manifest = copy.join("Cargo.toml");
    cargo.locked = copy.join("Cargo.lock").exists();
    let mut extraction = RustExtractor.extract(&RustOptions {
        cargo,
        package: Some(format!("{}@{}", package.name, package.version)),
        fresh: false,
    })?;
    extraction.package.extensions.insert(
        "registry".to_owned(),
        serde_json::Value::String("crates.io".to_owned()),
    );
    Ok(extraction)
}

fn copy_source(from: &Path, to: &Path) -> Result<()> {
    fs::create_dir(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name();
        if name == ".cargo" {
            continue;
        }
        let kind = entry.file_type()?;
        let target = to.join(name);
        if kind.is_dir() {
            copy_source(&entry.path(), &target)?;
        } else {
            ensure!(
                kind.is_file(),
                "unexpected linked or special file in published crate {}",
                entry.path().display()
            );
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}
