//! Fast path for pinned releases with no install-time resolution to perform.
//! Stage outside node_modules so npm never sees a partially extracted package.
use std::{
    fs,
    io::{self, Read},
    path::Path,
    process::Command,
};

use anyhow::{Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use flate2::read::GzDecoder;
use grain_model::{Dependency, DependencyGraph, Ecosystem, PackageId};
use serde_json::Value;
use sha2::{Digest, Sha512};

use super::{NpmOptions, PUBLIC_REGISTRY};

const MAX_ARCHIVE: u64 = 16 << 20;
const MAX_CONTENT: u64 = 64 << 20;
const MAX_FILES: usize = 8192;

fn eligible(manifest: &Value, name: &str, version: &str) -> bool {
    manifest["name"] == name
        && manifest["version"] == version
        && ![
            "dependencies",
            "optionalDependencies",
            "peerDependencies",
            "bundleDependencies",
            "bundledDependencies",
            "os",
            "cpu",
            "libc",
            "bin",
            "engines",
            "workspaces",
        ]
        .iter()
        .any(|key| manifest.get(key).is_some())
}

fn download(url: &str, file: &Path, limit: u64) -> Result<Vec<u8>> {
    crate::run(
        Command::new("curl")
            .args([
                "-q",
                "-fsS",
                "--proto",
                "=https",
                "--max-time",
                "5",
                "--max-filesize",
                &limit.to_string(),
                "-o",
            ])
            .arg(file)
            .arg(url),
        "download npm release",
    )?;
    ensure!(fs::metadata(file)?.len() <= limit, "oversized npm release");
    Ok(fs::read(file)?)
}

fn metadata_for(path: Option<&Path>, scratch: &Path, name: &str, version: &str) -> Result<Value> {
    let bytes = if let Some(path) = path {
        ensure!(
            fs::metadata(path)?.len() <= 2 << 20,
            "oversized npm metadata"
        );
        fs::read(path)?
    } else {
        let url = format!("{PUBLIC_REGISTRY}{}/{version}", name.replace('/', "%2f"));
        download(&url, &scratch.join("metadata.json"), 2 << 20)?
    };
    Ok(serde_json::from_slice(&bytes)?)
}

pub(super) fn stage(
    options: &NpmOptions,
    name: &str,
    scratch: &Path,
    workspace: &Path,
) -> Result<Option<DependencyGraph>> {
    let Some(metadata) = &options.public_tarball else {
        return Ok(None);
    };
    if options.offline
        || options.npmrc.is_some()
        || options.types_package.is_some()
        || options.registry.as_deref() != Some(PUBLIC_REGISTRY)
        || !cfg!(unix)
    {
        return Ok(None);
    }
    let Some(version) = options
        .spec
        .strip_prefix(name)
        .and_then(|s| s.strip_prefix('@'))
        .filter(|s| semver::Version::parse(s).is_ok())
    else {
        return Ok(None);
    };
    let _phase = grain_core::profile::phase("npm.public_tarball");
    let Ok(release) = metadata_for(metadata.as_deref(), scratch, name, version) else {
        return Ok(None);
    };
    let basename = name.rsplit('/').next().unwrap();
    let tarball = format!("{PUBLIC_REGISTRY}{name}/-/{basename}-{version}.tgz");
    if !eligible(&release, name, version)
        || release["dist"]["tarball"] != tarball
        || !["types", "typings", "exports"]
            .iter()
            .any(|key| release.get(key).is_some())
        || release["dist"]["unpackedSize"]
            .as_u64()
            .is_some_and(|n| n > MAX_CONTENT)
        || release["dist"]["fileCount"]
            .as_u64()
            .is_some_and(|n| n > MAX_FILES as u64)
    {
        return Ok(None);
    }
    let Some(integrity) = release["dist"]["integrity"]
        .as_str()
        .and_then(|s| s.strip_prefix("sha512-"))
    else {
        return Ok(None);
    };
    let Ok(bytes) = download(&tarball, &scratch.join("release.tgz"), MAX_ARCHIVE) else {
        return Ok(None);
    };
    ensure!(
        STANDARD.encode(Sha512::digest(&bytes)) == integrity,
        "npm archive integrity mismatch"
    );
    let staged = scratch.join("unpacked");
    if unpack(&bytes, &staged, name, version).is_err() {
        return Ok(None);
    }
    let target = workspace.join("node_modules").join(name);
    fs::create_dir_all(target.parent().unwrap())?;
    fs::rename(staged, target)?;
    Ok(Some(DependencyGraph {
        dependencies: vec![Dependency {
            from: PackageId::new(Ecosystem::Npm, "grain-registry-input", "0.0.0"),
            alias: name.to_owned(),
            to: PackageId::new(Ecosystem::Npm, name, version),
            condition: None,
        }],
    }))
}

fn unpack(bytes: &[u8], destination: &Path, name: &str, version: &str) -> Result<()> {
    let mut archive = tar::Archive::new(GzDecoder::new(bytes).take(MAX_CONTENT + 1));
    let mut declarations = false;
    let mut previous_directory = std::path::PathBuf::new();
    // Raw records only. Let npm handle links, extension headers and nonstandard layouts.
    for (index, entry) in archive.entries()?.raw(true).enumerate() {
        let mut entry = entry?;
        ensure!(
            index < MAX_FILES && entry.header().entry_type().is_file(),
            "unsupported npm entry"
        );
        let path = entry.path_bytes();
        let relative = std::str::from_utf8(&path)?
            .strip_prefix("package/")
            .unwrap_or("");
        ensure!(
            relative.split('/').all(|part| !matches!(
                part,
                "" | "." | ".." | "node_modules" | ".npmrc"
            ) && !part.contains(['\\', ':', '\0'])),
            "unsupported npm path"
        );
        declarations |= relative.ends_with(".d.ts")
            || relative.ends_with(".d.cts")
            || relative.ends_with(".d.mts");
        let target = destination.join(relative);
        let directory = target.parent().unwrap();
        if directory != previous_directory {
            fs::create_dir_all(directory)?;
            previous_directory = directory.to_owned();
        }
        let mut file = fs::File::create_new(target)?;
        let size = entry.size();
        ensure!(
            io::copy(&mut entry, &mut file)? == size,
            "truncated npm entry"
        );
    }
    let mut reader = archive.into_inner();
    io::copy(&mut reader, &mut io::sink())?;
    ensure!(
        reader.limit() > 0 && declarations,
        "unsupported npm archive"
    );
    let manifest = destination.join("package.json");
    ensure!(
        fs::metadata(&manifest)?.len() <= 2 << 20,
        "oversized npm manifest"
    );
    let manifest = serde_json::from_slice(&fs::read(manifest)?)?;
    ensure!(
        eligible(&manifest, name, version),
        "npm manifest requires installation"
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{Compression, write::GzEncoder};
    use serde_json::json;

    fn archive(manifest: &Value, file: &str, kind: tar::EntryType) -> Vec<u8> {
        let mut tar = tar::Builder::new(GzEncoder::new(Vec::new(), Compression::fast()));
        for (path, contents, kind) in [
            (
                "package/package.json",
                manifest.to_string(),
                tar::EntryType::Regular,
            ),
            (file, "export type Answer = 42;".to_owned(), kind),
        ] {
            let mut header = tar::Header::new_ustar();
            header.as_mut_bytes()[..path.len()].copy_from_slice(path.as_bytes());
            header.set_entry_type(kind);
            header.set_size(contents.len() as u64);
            header.set_cksum();
            tar.append(&header, contents.as_bytes()).unwrap();
        }
        tar.into_inner().unwrap().finish().unwrap()
    }

    #[test]
    fn checks_the_shipped_manifest_and_declared_files() {
        let manifest = json!({"name":"@acme/widget", "version":"1.0.0", "types":"dist/index.d.ts"});
        let bytes = archive(
            &manifest,
            "package/dist/index.d.ts",
            tar::EntryType::Regular,
        );
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        unpack(&bytes, root, "@acme/widget", "1.0.0").unwrap();
        assert_eq!(
            fs::read_to_string(root.join("dist/index.d.ts")).unwrap(),
            "export type Answer = 42;"
        );
        for field in [
            "dependencies",
            "peerDependencies",
            "optionalDependencies",
            "bundledDependencies",
            "os",
            "cpu",
            "engines",
        ] {
            let mut changed = manifest.clone();
            changed[field] = json!({"another":"*"});
            let bytes = archive(&changed, "package/dist/index.d.ts", tar::EntryType::Regular);
            assert!(unpack(&bytes, &root.join(field), "@acme/widget", "1.0.0").is_err());
        }
        assert!(unpack(&bytes, &root.join("version"), "@acme/widget", "2.0.0").is_err());
        assert!(unpack(&bytes, &root.join("identity"), "widget", "1.0.0").is_err());
    }

    #[test]
    fn rejects_links_and_ambiguous_or_escaping_archive_paths() {
        let manifest = json!({"name":"widget", "version":"1.0.0"});
        for (file, kind) in [
            ("package/../outside.d.ts", tar::EntryType::Regular),
            ("package//absolute.d.ts", tar::EntryType::Regular),
            ("package/node_modules/hidden.d.ts", tar::EntryType::Regular),
            ("package/alias.d.ts", tar::EntryType::Symlink),
            ("package/alias.d.ts", tar::EntryType::Link),
            ("package/index.js", tar::EntryType::Regular),
            ("package/package.json", tar::EntryType::Regular),
        ] {
            let dir = tempfile::tempdir().unwrap();
            let bytes = archive(&manifest, file, kind);
            assert!(
                unpack(&bytes, &dir.path().join("stage"), "widget", "1.0.0").is_err(),
                "{file}"
            );
            assert!(!dir.path().join("outside.d.ts").exists());
        }
    }
}
