use std::{fs, process::Command};

use anyhow::{Context, Result, ensure};
use grain_core::{Extraction, Extractor};
use grain_extractor_python::{PythonExtractor, PythonOptions};
use grain_model::Ecosystem;
use serde::Deserialize;

#[derive(Deserialize)]
struct Release {
    info: Info,
    urls: Vec<File>,
}
#[derive(Deserialize)]
struct Info {
    name: String,
    version: String,
}
#[derive(Deserialize)]
struct File {
    filename: String,
    url: String,
    size: u64,
    digests: Digests,
    yanked: bool,
}
#[derive(Deserialize)]
struct Digests {
    sha256: String,
}

fn download(url: &str, path: &std::path::Path, limit: u64) -> Result<()> {
    super::run(
        Command::new("curl")
            .args([
                "-q",
                "-fsS",
                "--proto",
                "=https",
                "--max-time",
                "35",
                "--max-filesize",
                &limit.to_string(),
                "-o",
            ])
            .arg(path)
            .arg(url),
        "download PyPI artifact",
    )?;
    ensure!(
        fs::metadata(path)?.len() <= limit,
        "PyPI download exceeded size limit"
    );
    Ok(())
}

pub(super) fn extract(spec: &str) -> Result<Extraction> {
    let (name, version) = spec
        .split_once("==")
        .or_else(|| spec.split_once('@'))
        .unwrap_or((spec, "latest"));
    let name = Ecosystem::Pypi.normalize(name);
    ensure!(
        !name.is_empty()
            && name.len() <= 214
            && !name.starts_with('-')
            && !name.ends_with('-')
            && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'),
        "invalid PyPI name"
    );
    ensure!(
        !version.is_empty()
            && version.len() <= 128
            && version.as_bytes()[0].is_ascii_alphanumeric()
            && version
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b".+!-_".contains(&b)),
        "invalid PyPI version"
    );
    let dir = tempfile::tempdir()?;
    let metadata = dir.path().join("release.json");
    let url = if version == "latest" {
        format!("https://pypi.org/pypi/{name}/json")
    } else {
        format!("https://pypi.org/pypi/{name}/{version}/json")
    };
    download(&url, &metadata, 16 << 20)?;
    let release: Release = serde_json::from_slice(&fs::read(metadata)?)?;
    ensure!(
        name == Ecosystem::Pypi.normalize(&release.info.name)
            && (version == "latest" || release.info.version == version),
        "PyPI returned a different release"
    );
    let wheel = release
        .urls
        .into_iter()
        .filter(|f| {
            !f.yanked
                && f.filename.ends_with(".whl")
                && f.size <= 64 << 20
                && f.url
                    .starts_with("https://files.pythonhosted.org/packages/")
        })
        .min_by_key(|f| (!f.filename.ends_with("-none-any.whl"), f.size))
        .context("no suitable wheel available")?;
    let source = dir.path().join("package.whl");
    download(&wheel.url, &source, 64 << 20)?;
    let mut result = PythonExtractor.extract(&PythonOptions {
        source,
        name,
        version: release.info.version,
        sha256: Some(wheel.digests.sha256),
    })?;
    result.inputs = Default::default();
    Ok(result)
}
