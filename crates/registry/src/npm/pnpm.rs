//! Optional installer for the hosted registry's exact public releases.
use super::*;

pub(super) fn pinned<'a>(options: &'a NpmOptions, package: &str) -> Option<&'a str> {
    if options.offline
        || options.npmrc.is_some()
        || options.types_package.is_some()
        || options.registry.as_deref() != Some(PUBLIC_REGISTRY)
    {
        return None;
    }
    let version = options.spec.strip_prefix(package)?.strip_prefix('@')?;
    semver::Version::parse(version).ok()?;
    Some(version)
}

pub(super) fn install(root: &Path, package: &str, version: &str) -> Result<()> {
    // An extraction can be nested inside the host's own pnpm workspace.
    // Keep both installation and the recursive lockfile reader inside ours.
    fs::write(root.join("pnpm-workspace.yaml"), "packages: []\n")?;
    let manifest = root.join("package.json");
    let mut input: serde_json::Value = serde_json::from_slice(&fs::read(&manifest)?)?;
    input["dependencies"] = json!({ (package): version });
    fs::write(manifest, serde_json::to_vec(&input)?)?;
    let mut command = Command::new("pnpm");
    command.current_dir(root).args([
        "install",
        "--ignore-scripts",
        "--no-frozen-lockfile",
        "--package-import-method=hardlink",
        "--registry",
        PUBLIC_REGISTRY,
        "--reporter=append-only",
    ]);
    if std::env::var_os("npm_config_omit").is_some_and(|v| v == "optional") {
        command.arg("--no-optional");
    }
    let output = command.output().context("run pnpm install")?;
    ensure!(
        output.status.success(),
        "pnpm install failed ({}): {}{}",
        output.status,
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_pinned_public_requests_can_switch_installers() {
        let mut options = NpmOptions {
            spec: "@scope/tool@8.0.0-rc.45".into(),
            registry: Some(PUBLIC_REGISTRY.into()),
            public_tarball: None,
            npmrc: None,
            typescript: None,
            subpath: None,
            mode: ResolutionMode::Auto,
            offline: false,
            types_package: None,
        };
        let eligible = |o: &NpmOptions| pinned(o, "@scope/tool").is_some();
        assert!(eligible(&options));
        options.offline = true;
        assert!(!eligible(&options));
        options.offline = false;
        options.npmrc = Some("private.npmrc".into());
        assert!(!eligible(&options));
        options.npmrc = None;
        options.types_package = Some("@types/tool".into());
        assert!(!eligible(&options));
        options.types_package = None;
        options.registry = None;
        assert!(!eligible(&options));
        options.registry = Some(PUBLIC_REGISTRY.into());
        options.spec = "@scope/tool@latest".into();
        assert!(!eligible(&options));
    }
}
