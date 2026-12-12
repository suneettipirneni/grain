//! Obtain published API metadata and feed it to Grain's language adapters.

mod npm;
mod pypi;
mod rust;

use std::process::Command;

use anyhow::{Context, Result, ensure};
use grain_core::{Extraction, Extractor};

pub use npm::NpmOptions;
pub use rust::RustRegistryOptions;

#[derive(Debug, Clone)]
pub enum RegistryPackage {
    Npm(NpmOptions),
    Cargo(RustRegistryOptions),
    Pypi(String),
}

pub struct RegistryExtractor;

impl Extractor for RegistryExtractor {
    type Options = RegistryPackage;

    fn extract(&self, package: &RegistryPackage) -> Result<Extraction> {
        match package {
            RegistryPackage::Pypi(spec) => pypi::extract(spec),
            RegistryPackage::Npm(options) => npm::extract(options),
            RegistryPackage::Cargo(options) => rust::extract(options),
        }
    }
}

fn run(command: &mut Command, operation: &str) -> Result<()> {
    let result = command
        .output()
        .with_context(|| format!("run {operation}"))?;
    ensure!(
        result.status.success(),
        "{operation} failed ({}): {}",
        result.status,
        String::from_utf8_lossy(&result.stderr).trim()
    );
    Ok(())
}
