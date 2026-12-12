mod source;

use std::{fs::File, io::Read, process::Command};

use anyhow::{Context, Result, ensure};
use flate2::read::GzDecoder;
use grain_core::Extraction;
use grain_extractor_rust::{RUSTDOC_FORMAT, from_rustdoc};
use grain_model::{Dependency, DependencyGraph, Ecosystem, PackageId};
use semver::Version;
use serde::Deserialize;
use serde_json::Value;

use crate::run;

const MAX_ARTIFACT_BYTES: u64 = 512 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct RustRegistryOptions {
    pub name: String,
    pub version: Option<String>,
    pub docs_url: String,
    pub target: Option<String>,
    /// Build the downloaded crate and its dependencies locally.
    pub build: bool,
    pub build_toolchain: String,
    pub offline: bool,
}

pub(super) fn extract(options: &RustRegistryOptions) -> Result<Extraction> {
    let spec = RustSpec::parse(options)?;
    if options.build {
        return source::build(options, &spec);
    }
    ensure!(
        !options.offline,
        "--offline requires --build for Cargo registry packages"
    );
    let target = options
        .target
        .as_deref()
        .map_or_else(String::new, |target| format!("/{target}"));
    let url = format!(
        "{}/crate/{}{target}/json/{RUSTDOC_FORMAT}.gz",
        options.docs_url.trim_end_matches('/'),
        spec.route(),
    );
    let dir = tempfile::tempdir()?;
    let artifact = dir.path().join("rustdoc.json.gz");
    let mut command = Command::new("curl");
    command
        .args([
            "-q",
            "--fail",
            "--silent",
            "--show-error",
            "--location",
            "--max-redirs",
            "4",
            "--retry",
            "2",
            "--retry-max-time",
            "20",
            "--connect-timeout",
            "15",
            "--max-time",
            "120",
            "--proto",
            "=https,http",
            "--proto-redir",
            "=https,http",
            "--max-filesize",
        ])
        .arg(MAX_ARTIFACT_BYTES.to_string())
        .arg("--output")
        .arg(&artifact)
        .arg(&url);
    run(
        &mut command,
        &format!("download hosted rustdoc JSON from {url}"),
    )
    .context("find a compatible docs.rs build, or use --build for a trusted crate")?;
    let mut json = Vec::new();
    GzDecoder::new(File::open(artifact)?)
        .take(MAX_ARTIFACT_BYTES + 1)
        .read_to_end(&mut json)
        .context("decompress hosted rustdoc JSON")?;
    ensure!(
        json.len() as u64 <= MAX_ARTIFACT_BYTES,
        "hosted rustdoc JSON exceeds the size limit"
    );
    let mut output = decode(&spec, &json)?;
    let package = &mut output.package;
    let browser = format!(
        "{}/crate/{}/{}/source/",
        options.docs_url.trim_end_matches('/'),
        package.id.name,
        package.id.version,
    );
    for symbol in &mut package.symbols {
        if let Some(source) = &mut symbol.source
            && source.file.split('/').all(|segment| {
                !matches!(segment, "" | "." | "..")
                    && segment
                        .bytes()
                        .all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(&byte))
            })
        {
            source.url = Some(format!("{browser}{}#{}", source.file, source.start[0]));
        }
    }
    Ok(output)
}

struct RustSpec {
    name: String,
    version: Option<Version>,
}

impl RustSpec {
    fn parse(options: &RustRegistryOptions) -> Result<Self> {
        ensure!(
            options
                .name
                .starts_with(|character: char| character.is_ascii_alphabetic())
                && options
                    .name
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte)),
            "expected a crates.io package name"
        );
        if let Some(target) = &options.target {
            ensure!(
                target.starts_with(|character: char| character.is_ascii_alphanumeric())
                    && target
                        .bytes()
                        .all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte)),
                "expected a Rust target triple"
            );
        }
        let version = options
            .version
            .as_deref()
            .filter(|value| *value != "latest")
            .map(Version::parse)
            .transpose()
            .context("expected an exact Cargo version or latest")?;
        Ok(Self {
            name: options.name.clone(),
            version,
        })
    }

    fn route(&self) -> String {
        let version = self
            .version
            .as_ref()
            .map(ToString::to_string)
            .unwrap_or_else(|| "latest".to_owned());
        format!("{}/{version}", self.name)
    }
}

#[derive(Deserialize)]
struct RustdocIdentity<'a> {
    crate_version: Option<&'a str>,
    #[serde(borrow)]
    external_crates: std::collections::BTreeMap<&'a str, HostedDependency<'a>>,
}

#[derive(Deserialize)]
struct HostedDependency<'a> {
    name: &'a str,
    html_root_url: Option<&'a str>,
}

fn decode(spec: &RustSpec, json: &[u8]) -> Result<Extraction> {
    let identity: RustdocIdentity<'_> =
        serde_json::from_slice(json).context("read hosted rustdoc metadata")?;
    let version = identity
        .crate_version
        .context("docs.rs did not record a crate version")?;
    let version = Version::parse(version).context("invalid crate version in hosted rustdoc")?;
    ensure!(
        spec.version
            .as_ref()
            .is_none_or(|expected| *expected == version),
        "docs.rs returned a different crate version"
    );
    let origin = PackageId::new(Ecosystem::Cargo, &spec.name, version.to_string());
    let mut dependencies = Vec::new();
    for external in identity.external_crates.into_values() {
        let Some(root) = external
            .html_root_url
            .and_then(|root| root.strip_prefix("https://docs.rs/"))
        else {
            continue;
        };
        let mut parts = root.split('/');
        let (Some(name), Some(version)) = (parts.next(), parts.next()) else {
            continue;
        };
        let Ok(version) = Version::parse(version) else {
            continue;
        };
        dependencies.push(Dependency {
            from: origin.clone(),
            alias: external.name.to_owned(),
            to: PackageId::new(Ecosystem::Cargo, name, version.to_string()),
            condition: None,
        });
    }
    dependencies.sort();
    dependencies.dedup();
    let dependencies = DependencyGraph { dependencies };
    let mut package = from_rustdoc(json, origin, &dependencies)?;
    package
        .extensions
        .insert("registry".to_owned(), Value::String("docs.rs".to_owned()));
    Ok(Extraction {
        inputs: grain_core::ExtractionInputs::default(),
        package,
        dependencies,
    })
}

#[cfg(test)]
mod tests {
    use super::{RustRegistryOptions, RustSpec, decode};

    fn options(name: &str, version: Option<&str>) -> RustRegistryOptions {
        RustRegistryOptions {
            name: name.to_owned(),
            version: version.map(str::to_owned),
            docs_url: "https://docs.rs".to_owned(),
            target: None,
            build: false,
            build_toolchain: String::new(),
            offline: false,
        }
    }

    #[test]
    fn accepts_latest_or_an_exact_cargo_version() {
        assert_eq!(
            RustSpec::parse(&options("serde", None)).unwrap().route(),
            "serde/latest"
        );
        assert_eq!(
            RustSpec::parse(&options("serde", Some("1.2.3-alpha.1")))
                .unwrap()
                .route(),
            "serde/1.2.3-alpha.1"
        );
        assert!(RustSpec::parse(&options("../serde", None)).is_err());
        assert!(RustSpec::parse(&options("serde", Some("^1.2"))).is_err());
    }

    #[test]
    fn rejects_a_response_for_the_wrong_version() {
        let spec = RustSpec::parse(&options("fixture", Some("1.2.3"))).unwrap();
        let error = decode(&spec, br#"{"crate_version":"2.0.0","external_crates":{}}"#)
            .err()
            .expect("wrong version should fail");
        assert!(error.to_string().contains("different crate version"));
    }

    #[test]
    fn imports_the_hosted_dependency_version_for_links() {
        let spec = RustSpec::parse(&options("fixture", None)).unwrap();
        let extraction = decode(&spec, br#"{
            "root": 1, "format_version": 61, "crate_version": "1.2.3",
            "index": {"1": {"name": "fixture", "visibility": "public", "inner": {"module": {"is_crate": true,"items":[]}}}},
            "external_crates": {
                "1": {"name": "std", "html_root_url": "https://doc.rust-lang.org/"},
                "2": {"name": "dep_lib", "html_root_url": "https://docs.rs/dep-name/3.4.5/"}
            }
        }"#).unwrap();
        assert_eq!(extraction.package.id.version, "1.2.3");
        let [edge] = &extraction.dependencies.dependencies[..] else {
            panic!("expected one published dependency")
        };
        assert_eq!(edge.alias, "dep_lib");
        assert_eq!(edge.to.name, "dep-name");
        assert_eq!(edge.to.version, "3.4.5");
    }
}
