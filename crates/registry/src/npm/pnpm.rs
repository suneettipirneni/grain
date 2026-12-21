//! Optional installer for the hosted registry's exact public releases.
use super::*;

pub(super) fn pinned<'a>(options: &'a NpmOptions, package: &str) -> Option<&'a str> {
    if options.npmrc.is_some() || options.registry.as_deref() != Some(PUBLIC_REGISTRY) {
        return None;
    }
    let version = options.spec.strip_prefix(package)?.strip_prefix('@')?;
    semver::Version::parse(version).ok()?;
    Some(version)
}

pub(super) fn install(root: &Path, specs: &[&str], offline: bool) -> Result<()> {
    // An extraction can be nested inside the host's own pnpm workspace.
    // Keep both installation and the recursive lockfile reader inside ours.
    fs::write(root.join("pnpm-workspace.yaml"), "packages: []\n")?;
    let manifest = root.join("package.json");
    let mut input: serde_json::Value = serde_json::from_slice(&fs::read(&manifest)?)?;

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
    if offline {
        command.arg("--offline");
    }
    for (index, &spec) in specs.iter().enumerate() {
        let package = name(spec)?;
        let version = spec[package.len()..].strip_prefix('@').unwrap_or("latest");
        // Keep the original package pinned when adding or retrying @types.
        input["dependencies"][package] = json!(version);
        fs::write(&manifest, serde_json::to_vec(&input)?)?;
        let output = command.output().context("run pnpm install")?;
        if output.status.success() {
            return Ok(());
        }
        let message = format!(
            "{}{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        ensure!(
            index + 1 < specs.len() && missing_release(&message, spec),
            "pnpm install {spec} failed ({}): {message}",
            output.status
        );
    }
    anyhow::bail!("no pnpm install candidates")
}

fn missing_release(message: &str, spec: &str) -> bool {
    message.contains(&format!(
        "[ERR_PNPM_NO_MATCHING_VERSION] No matching version found for {spec} while fetching"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relax_only_the_missing_direct_types_selector() {
        let message = "[ERR_PNPM_NO_MATCHING_VERSION] No matching version found for @types/react@~19.3.0 while fetching it from https://registry.npmjs.org/";
        assert!(missing_release(message, "@types/react@~19.3.0"));
        assert!(!missing_release(message, "@types/react@~19.3"));
        assert!(!missing_release(message, "@types/node@22"));
        assert!(!missing_release("network error", "@types/react@~19.3.0"));
    }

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
        assert!(eligible(&options));
        options.offline = false;
        options.npmrc = Some("private.npmrc".into());
        assert!(!eligible(&options));
        options.npmrc = None;
        options.types_package = Some("@types/tool".into());
        assert!(eligible(&options));
        options.types_package = None;
        options.registry = None;
        assert!(!eligible(&options));
        options.registry = Some(PUBLIC_REGISTRY.into());
        options.spec = "@scope/tool@latest".into();
        assert!(!eligible(&options));
    }
}
