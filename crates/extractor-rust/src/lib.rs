//! Rust adapter for rustdoc JSON format 61.

mod convert;
mod render;

pub use convert::RUSTDOC_FORMAT;

use std::{fs, path::PathBuf};

use anyhow::{Context, Result};
use grain_core::{Extraction, Extractor};
use grain_model::{DependencyGraph, Package, PackageId};
use grain_resolver::{CargoOptions, CargoResolver};
use serde_json::Value;

pub struct RustExtractor;

#[derive(Debug, Clone)]
pub struct RustOptions {
    pub cargo: CargoOptions,
    pub package: Option<String>,
    /// Isolate compiler outputs for a fresh extraction instead of reusing Cargo artifacts.
    pub fresh: bool,
}

impl Extractor for RustExtractor {
    type Options = RustOptions;

    fn extract(&self, options: &Self::Options) -> Result<Extraction> {
        let metadata = CargoResolver::query(&options.cargo)?;
        let package = metadata.select(options.package.as_deref())?;
        let target = package
            .targets
            .iter()
            .find(|target| {
                target.kind.iter().any(|kind| {
                    matches!(
                        kind.as_str(),
                        "lib" | "rlib" | "dylib" | "cdylib" | "staticlib" | "proc-macro"
                    )
                })
            })
            .context("Graindoc needs a Cargo library target")?;
        // Let Cargo own compiler invalidation (sources, features, toolchain, build scripts).
        // A dedicated target tree avoids interfering with the user's normal cargo doc output.
        let fresh = options
            .fresh
            .then(|| tempfile::Builder::new().prefix("grain-rustdoc-").tempdir())
            .transpose()?;
        let target_dir = fresh
            .as_ref()
            .map(|d| d.path().to_owned())
            .unwrap_or_else(|| metadata.target_directory.join("grain-rustdoc"));
        fs::create_dir_all(&target_dir)?;
        // Cargo's lock ends when the command exits. Keep our lock through reading its JSON,
        // so another extraction cannot replace the artifact between compilation and conversion.
        let lock = fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(target_dir.join(".grain-extract.lock"))?;
        lock.lock().context("lock Rust extraction outputs")?;
        let mut command = options.cargo.command("rustdoc");
        command
            .args([
                "--package",
                &format!("{}@{}", package.name, package.version),
                "--lib",
                "--target-dir",
            ])
            .arg(&target_dir);
        let mut docs = target_dir.clone();
        if let Some(target) = &options.cargo.target {
            command.args(["--target", target]);
            docs.push(target);
        }
        command.args([
            "--",
            "-Z",
            "unstable-options",
            "--output-format",
            "json",
            "--document-private-items",
            "--document-hidden-items",
        ]);
        let output = command.output().context("invoke cargo rustdoc")?;
        anyhow::ensure!(
            output.status.success(),
            "cargo rustdoc failed ({}): {}",
            output.status,
            String::from_utf8_lossy(&output.stderr).trim()
        );
        let file = docs
            .join("doc")
            .join(format!("{}.json", target.name.replace('-', "_")));
        let json = fs::read(&file).with_context(|| format!("read {}", file.display()))?;
        let dependencies = metadata.graph()?;
        let mut model = from_rustdoc(&json, package.coordinate(), &dependencies)?;
        // rustdoc's compiler warnings include invalid native intra-doc links.
        // Cargo also writes progress lines to stderr. Those do not enter the model.
        for warning in String::from_utf8_lossy(&output.stderr)
            .lines()
            .filter_map(|line| line.strip_prefix("warning: "))
        {
            if warning.contains("generated ") && warning.ends_with("warning") {
                continue;
            }
            model.diagnostics.push(grain_model::Diagnostic {
                code: "grain-rustdoc-warning".to_owned(),
                severity: grain_model::Severity::Warning,
                message: warning.to_owned(),
                symbol: None,
                source: None,
            });
        }
        let mut inputs = grain_core::ExtractionInputs {
            paths: metadata
                .packages
                .iter()
                .map(|p| p.manifest_path.parent().unwrap().to_owned())
                .collect(),
            uncacheable: metadata
                .packages
                .iter()
                .any(|p| {
                    p.targets.iter().any(|t| {
                        t.kind
                            .iter()
                            .any(|k| k == "custom-build" || k == "proc-macro")
                    })
                })
                .then(|| "Rust build scripts or procedural macros have undeclared inputs".into()),
        };
        // Pinned rustup tools can still be replaced locally; include their actual installed files.
        let mut rustc = std::process::Command::new("rustc");
        if let Some(toolchain) = &options.cargo.toolchain {
            rustc.arg(format!("+{toolchain}"));
        }
        let sysroot = rustc
            .args(["--print", "sysroot"])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .filter(|s| !s.trim().is_empty());
        if let Some(sysroot) = sysroot {
            let root = PathBuf::from(sysroot.trim());
            inputs.paths.extend([
                root.join("bin/rustc"),
                root.join("bin/rustdoc"),
                root.join("lib"),
            ]);
        } else {
            inputs.uncacheable = Some("Rust toolchain identity unavailable".into());
        }
        Ok(Extraction {
            inputs,
            package: model,
            dependencies,
        })
    }
}

pub fn from_rustdoc(
    json: &[u8],
    package: PackageId,
    dependencies: &DependencyGraph,
) -> Result<Package> {
    let document: Value = serde_json::from_slice(json).context("decode rustdoc JSON")?;
    convert::convert(&document, package, dependencies)
}
