mod pnpm;
mod public;

use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use anyhow::{Context, Result, ensure};
use grain_core::{Extraction, PackageResolver, ResolverProject};
use grain_extractor_typescript::{
    HostedEntry, MissingHostedDeclarations, ResolutionMode, TypeScriptManifest, TypeScriptOptions,
    extract_hosted,
};
use grain_model::{Dependency, DependencyGraph, Ecosystem, PackageId};
use grain_resolver::Manager;
use serde::Deserialize;
use serde_json::json;

const COMPILER_VERSION: &str = "7.1.2";
const PUBLIC_REGISTRY: &str = "https://registry.npmjs.org/";

#[derive(Debug, Clone)]
pub struct NpmOptions {
    pub spec: String,
    pub registry: Option<String>,
    /// Direct public download, optionally using already fetched version metadata.
    pub public_tarball: Option<Option<PathBuf>>,
    pub npmrc: Option<PathBuf>,
    pub typescript: Option<PathBuf>,
    pub subpath: Option<String>,
    pub mode: ResolutionMode,
    pub offline: bool,
    pub types_package: Option<String>,
}

pub(super) fn extract(options: &NpmOptions) -> Result<Extraction> {
    let package_name = name(&options.spec)?;
    if let Some(companion) = &options.types_package {
        name(companion)?;
    }
    let subpath = options.subpath.as_deref().unwrap_or(".");
    ensure!(
        subpath == "." || subpath.strip_prefix("./").is_some_and(valid_subpath),
        "expected an npm export subpath such as ./core"
    );
    if let Some(registry) = &options.registry {
        ensure!(
            registry.starts_with("https://") || registry.starts_with("http://"),
            "expected an HTTP(S) npm registry URL"
        );
    }
    let dir = tempfile::tempdir()?;
    let workspace = dir.path().join("package");
    init_project(&workspace)?;
    let config = options
        .npmrc
        .as_ref()
        .map(fs::canonicalize)
        .transpose()
        .context("resolve npm configuration path")?;
    let mut direct = public::stage(options, package_name, dir.path(), &workspace)?;
    let install_release = || {
        install(
            &workspace,
            &options.spec,
            options.registry.as_deref(),
            config.as_deref(),
            options.offline,
        )
        .context("install the published npm package and resolve its dependencies")
    };
    let mut manager = Manager::Npm;
    if direct.is_none() {
        if std::env::var_os("GRAIN_NPM_INSTALLER").is_some_and(|v| v == "pnpm")
            && let Some(version) = pnpm::pinned(options, package_name)
        {
            pnpm::install(&workspace, package_name, version)?;
            manager = Manager::Pnpm;
        } else {
            install_release()?;
        }
    }

    // A published package or its dependencies may themselves ship a package
    // named typescript. Load the compiler from the caller or an isolated install.
    let typescript = if grain_extractor_typescript::native_requested() {
        None
    } else if let Some(path) = &options.typescript {
        Some(
            path.canonicalize()
                .context("locate the requested TypeScript compiler")?,
        )
    } else if let Some(path) = local_compiler() {
        Some(path)
    } else {
        let compiler = dir.path().join("compiler");
        init_project(&compiler)?;
        let config = compiler.with_extension("npmrc");
        fs::write(&config, "")?;
        install(
            &compiler,
            &format!("typescript@{COMPILER_VERSION}"),
            Some(PUBLIC_REGISTRY),
            Some(&config),
            options.offline,
        )
        .context(
            "install Grain's TypeScript compiler or supply --typescript with a local compiler",
        )?;
        Some(compiler.join("node_modules/typescript"))
    };
    let manifest = installed_manifest(&workspace, package_name);
    let installed = read_identity(&manifest)?;
    ensure!(
        installed.name == package_name,
        "npm installed a package with a different name than {package_name}"
    );
    let compiler_options = TypeScriptOptions {
        manifest,
        entry: None,
        tsconfig: None,
        typescript,
        bundle: Vec::new(),
        entry_points: Vec::new(),
    };
    let specifier = export_name(package_name, subpath);
    let run_extractor = |specifier: &str,
                         types_manifest: Option<&Path>,
                         installed: Option<Manager>|
     -> Result<Extraction> {
        let mut compiler_options = compiler_options.clone();
        if options.subpath.is_none() && matches!(options.mode, ResolutionMode::Auto) {
            let declaration_manifest = types_manifest.unwrap_or(&compiler_options.manifest);
            compiler_options.entry_points = TypeScriptManifest::read(declaration_manifest)?
                .named_entries(declaration_manifest)?
                .into_iter()
                .filter(|point| point.file.is_file())
                .collect();
        }
        let extract = || {
            extract_hosted(
                &compiler_options,
                &HostedEntry {
                    workspace: &workspace,
                    specifier,
                    subpath,
                    mode: options.mode,
                    types_manifest,
                },
            )
        };
        let Some(installer) = installed else {
            return extract();
        };
        // Both readers see the same installed tree. Join before a possible
        // companion install changes that tree and preserve extraction errors.
        std::thread::scope(|scope| {
            let resolve = || {
                if matches!(installer, Manager::Pnpm) {
                    Manager::Pnpm.resolve(&ResolverProject {
                        root: workspace.clone(),
                        locked: true,
                        offline: false,
                    })
                } else {
                    installed_graph(workspace.clone(), options.offline)
                }
            };
            let graph = std::thread::Builder::new().spawn_scoped(scope, resolve);
            let mut extraction = extract()?;
            extraction.dependencies = match graph {
                Ok(worker) => worker.join().unwrap()?,
                Err(_) => resolve()?,
            };
            Ok(extraction)
        })
    };
    let mut declarations = None;
    let mut extraction = match &options.types_package {
        Some(companion) => {
            let package = name(companion)?;
            install(
                &workspace,
                companion,
                options.registry.as_deref(),
                config.as_deref(),
                options.offline,
            )
            .context("install the requested declaration package")?;
            let types_manifest = installed_manifest(&workspace, package);
            declarations = Some(read_identity(&types_manifest)?);
            run_extractor(
                &export_name(package, subpath),
                Some(&types_manifest),
                Some(Manager::Npm),
            )?
        }
        None => match run_extractor(&specifier, None, direct.is_none().then_some(manager)) {
            Ok(extraction) => extraction,
            Err(error)
                if error.is::<MissingHostedDeclarations>()
                    && !package_name.starts_with("@types/") =>
            {
                // The companion needs an actual npm project and lockfile.
                if matches!(manager, Manager::Pnpm) {
                    // Never mix npm and pnpm in the same dependency tree.
                    fs::rename(&workspace, dir.path().join("unused"))?;
                    init_project(&workspace)?;
                    install_release()?;
                    manager = Manager::Npm;
                } else if direct.take().is_some() {
                    fs::rename(workspace.join("node_modules"), dir.path().join("unused"))?;
                    install_release()?;
                }
                let candidates = compatible_types(&installed)?;
                install_candidates(
                    &workspace,
                    &candidates,
                    options.registry.as_deref(),
                    config.as_deref(),
                    options.offline,
                )
                .with_context(|| {
                    format!(
                        "{error}; try --types-package to select a different declaration package"
                    )
                })?;
                let types_manifest = installed_manifest(&workspace, name(&candidates[0])?);
                declarations = Some(read_identity(&types_manifest)?);
                run_extractor(&specifier, Some(&types_manifest), Some(Manager::Npm))?
            }
            Err(error) => return Err(error),
        },
    };

    if let Some(graph) = direct {
        extraction.dependencies = graph;
    }

    let mut provenance = json!({ "manager": if matches!(manager, Manager::Pnpm) { "pnpm" } else { "npm" }, "entry": subpath });
    // A scoped extraction still needs a switcher for sibling entry points.
    // Read only the manifest and file names, never compile sibling programs.
    if subpath != "."
        && declarations.is_none()
        && let Ok(points) = advertised_entries(&compiler_options.manifest)
    {
        provenance["entry_points"] = json!(points);
    }
    if let Some(declarations) = declarations {
        provenance["declarations"] =
            json!({ "name": declarations.name, "version": declarations.version });
    }
    extraction
        .package
        .extensions
        .insert("registry".to_owned(), provenance);
    Ok(extraction)
}

fn advertised_entries(manifest: &Path) -> Result<Vec<grain_model::EntryPoint>> {
    let package = TypeScriptManifest::read(manifest)?;
    let mut points: Vec<_> = package
        .named_entries(manifest)?
        .into_iter()
        .filter(|point| point.file.is_file())
        .map(|point| point.route)
        .collect();
    if package
        .declaration_entry(manifest)
        .is_some_and(|file| file.is_file())
        && !points.iter().any(|point| point.path == ".")
    {
        points.insert(
            0,
            grain_model::EntryPoint {
                path: ".".into(),
                conditions: vec![],
            },
        );
    }
    Ok(points)
}

fn installed_graph(workspace: PathBuf, offline: bool) -> Result<DependencyGraph> {
    // The common registry-only project contains the release and optionally
    // its declaration companion. npm already recorded their exact versions.
    // Leave workspaces, peers, aliases and transitive graphs to npm itself.
    if let Ok(bytes) = fs::read(workspace.join("package-lock.json"))
        && let Ok(lock) = serde_json::from_slice(&bytes)
        && let Some(graph) = leaf_graph(&lock)
    {
        return Ok(graph);
    }
    Manager::Npm
        .resolve(&ResolverProject {
            root: workspace,
            locked: true,
            offline,
        })
        .context("read the installed npm resolution")
}

fn leaf_graph(lock: &serde_json::Value) -> Option<DependencyGraph> {
    if lock["lockfileVersion"] != 3 {
        return None;
    }
    let packages = lock["packages"].as_object()?;
    let root = packages.get("")?;
    let direct = root["dependencies"].as_object()?;
    if packages.len() != direct.len() + 1 {
        return None;
    }
    let from = PackageId::new(
        Ecosystem::Npm,
        root["name"].as_str()?,
        root["version"].as_str()?,
    );
    let mut dependencies = Vec::with_capacity(direct.len());
    for (name, pin) in direct {
        let leaf = packages.get(&format!("node_modules/{name}"))?;
        let version = leaf["version"].as_str()?;
        if pin.as_str() != Some(version)
            || [
                "dependencies",
                "optionalDependencies",
                "peerDependencies",
                "bundleDependencies",
                "bundledDependencies",
                "link",
                "inBundle",
                "optional",
                "dev",
                "peer",
            ]
            .iter()
            .any(|key| leaf.get(*key).is_some())
            || leaf.get("name").is_some_and(|value| value != name)
        {
            return None;
        }
        dependencies.push(Dependency {
            from: from.clone(),
            alias: name.clone(),
            to: PackageId::new(Ecosystem::Npm, name, version),
            condition: None,
        });
    }
    dependencies.sort();
    Some(DependencyGraph { dependencies })
}

#[derive(Deserialize)]
struct Identity {
    name: String,
    version: String,
}

fn installed_manifest(workspace: &Path, name: &str) -> PathBuf {
    workspace
        .join("node_modules")
        .join(name)
        .join("package.json")
}

fn read_identity(manifest: &Path) -> Result<Identity> {
    serde_json::from_slice(
        &fs::read(manifest).with_context(|| format!("read {}", manifest.display()))?,
    )
    .context("read published package identity")
}

fn export_name(package: &str, subpath: &str) -> String {
    subpath
        .strip_prefix("./")
        .map_or_else(|| package.to_owned(), |path| format!("{package}/{path}"))
}

fn compatible_types(identity: &Identity) -> Result<[String; 3]> {
    let version =
        semver::Version::parse(&identity.version).context("read installed npm version")?;
    let name = identity.name.trim_start_matches('@').replace('/', "__");
    Ok([
        format!("@types/{name}@~{}.{}.0", version.major, version.minor),
        format!("@types/{name}@{}", version.major),
        format!("@types/{name}@latest"),
    ])
}

fn init_project(root: &Path) -> Result<()> {
    fs::create_dir(root)?;
    fs::write(
        root.join("package.json"),
        r#"{"name":"grain-registry-input","version":"0.0.0","private":true}"#,
    )?;
    Ok(())
}

fn install(
    root: &Path,
    spec: &str,
    registry: Option<&str>,
    npmrc: Option<&Path>,
    offline: bool,
) -> Result<()> {
    install_candidates(root, &[spec], registry, npmrc, offline)
}

fn install_candidates(
    root: &Path,
    specs: &[impl AsRef<str>],
    registry: Option<&str>,
    npmrc: Option<&Path>,
    offline: bool,
) -> Result<()> {
    for (index, spec) in specs.iter().enumerate() {
        let spec = spec.as_ref();
        let mut command = Command::new("npm");
        command.current_dir(root).args([
            "install",
            "--json",
            "--ignore-scripts",
            "--no-audit",
            "--no-fund",
            "--save-exact",
            "--package-lock",
            "--fetch-retries=2",
            "--fetch-retry-mintimeout=1000",
            "--fetch-retry-maxtimeout=5000",
            "--fetch-timeout=60000",
        ]);
        if let Some(registry) = registry {
            command.arg("--registry").arg(registry);
        }
        if let Some(npmrc) = npmrc {
            command.arg("--userconfig").arg(npmrc);
        }
        if offline {
            command.arg("--offline");
        }
        let output = command
            .arg("--")
            .arg(spec)
            .output()
            .with_context(|| format!("run npm install {spec}"))?;
        if output.status.success() {
            return Ok(());
        }
        // Only relax the requested range if npm could not find this exact
        // selector. A transitive ETARGET, registry failure or bad pin is fatal.
        ensure!(
            index + 1 < specs.len() && missing_release(&output.stdout, spec),
            "npm install {spec} failed ({}): {}",
            output.status,
            String::from_utf8_lossy(&output.stderr).trim()
        );
    }
    anyhow::bail!("no npm install candidates")
}

fn missing_release(stdout: &[u8], spec: &str) -> bool {
    let Ok(report) = serde_json::from_slice::<serde_json::Value>(stdout) else {
        return false;
    };
    let error = &report["error"];
    error["code"] == "ETARGET"
        && error["summary"] == format!("No matching version found for {spec}.")
}

fn local_compiler() -> Option<PathBuf> {
    let probe = r#"
        for (const name of ["grain-typescript", "typescript"]) {
            try {
                const file = require.resolve(name + "/package.json");
                if (require(file).exports?.["./sync"]) {
                    process.stdout.write(file);
                    break;
                }
            } catch (error) {
                if (error.code !== "MODULE_NOT_FOUND") throw error;
            }
        }
    "#;
    let result = Command::new("node").args(["-e", probe]).output().ok()?;
    if !result.status.success() {
        return None;
    }
    let output = String::from_utf8(result.stdout).ok()?;
    Path::new(output.trim()).parent().map(Path::to_owned)
}

fn name(spec: &str) -> Result<&str> {
    let (name, range) = match spec.rsplit_once('@').filter(|(name, _)| !name.is_empty()) {
        Some((name, range)) => (name, Some(range)),
        None => (spec, None),
    };
    let component = |value: &str| {
        value.starts_with(|c: char| c.is_ascii_alphanumeric())
            && value
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
    };
    ensure!(
        match name.strip_prefix('@') {
            Some(scoped) => scoped
                .split_once('/')
                .is_some_and(|(scope, name)| component(scope) && component(name)),
            None => component(name),
        } && range.is_none_or(|value| !value.is_empty()
            && value
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-_.*~^<>=|+ ".contains(&byte))),
        "expected an npm registry package name and optional version, range, or dist-tag"
    );
    Ok(name)
}

fn valid_subpath(path: &str) -> bool {
    path.split('/').all(|part| {
        !part.is_empty()
            && part != "."
            && part != ".."
            && part
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-_.~".contains(&byte))
    })
}

#[cfg(test)]
mod tests {
    use super::{Identity, compatible_types, leaf_graph, missing_release, name, valid_subpath};

    #[test]
    fn scoped_navigation_discovers_only_installed_declarations() {
        let dir = tempfile::tempdir().unwrap();
        let manifest = dir.path().join("package.json");
        std::fs::write(
            &manifest,
            r#"{"types":"./index.d.ts","exports":{
            "./v*":{"types":"./v*.d.ts"},
            "./other":{"import":{"types":"./other.d.ts"}},
            "./absent":"./missing.d.ts"
        }}"#,
        )
        .unwrap();
        for path in ["index.d.ts", "v10.d.ts", "v9.d.ts", "other.d.ts"] {
            std::fs::write(dir.path().join(path), "").unwrap();
        }
        let points = super::advertised_entries(&manifest).unwrap();
        assert_eq!(
            points.iter().map(|p| p.path.as_str()).collect::<Vec<_>>(),
            [".", "./other", "./v10", "./v9"]
        );
        assert_eq!(points[1].conditions, ["import"]);
    }

    #[test]
    fn reuses_only_complete_leaf_resolutions() {
        let lock = serde_json::json!({
            "lockfileVersion": 3,
            "packages": {
                "": {"name":"grain-registry-input","version":"0.0.0",
                    "dependencies":{"widget":"2.3.4","@types/widget":"2.3.0"}},
                "node_modules/widget": {"version":"2.3.4"},
                "node_modules/@types/widget": {"version":"2.3.0"}
            }
        });
        let edges = leaf_graph(&lock).unwrap().dependencies;
        assert_eq!(edges.len(), 2);
        assert_eq!(edges[0].alias, "@types/widget");
        assert_eq!(edges[0].to.version, "2.3.0");
        assert_eq!(edges[1].to.name, "widget");
        assert_eq!(edges[1].from.name, "grain-registry-input");

        for (path, replacement) in [
            ("/lockfileVersion", serde_json::json!(2)),
            (
                "/packages//dependencies/widget",
                serde_json::json!("^2.3.4"),
            ),
            (
                "/packages/node_modules~1widget",
                serde_json::json!({"version":"2.3.4","name":"other"}),
            ),
            (
                "/packages/node_modules~1widget",
                serde_json::json!({"version":"2.3.4","peerDependencies":{"peer":"*"}}),
            ),
        ] {
            let mut complex = lock.clone();
            *complex.pointer_mut(path).unwrap() = replacement;
            assert!(leaf_graph(&complex).is_none(), "{path}");
        }
        let mut transitive = lock;
        transitive["packages"]["node_modules/nested"] = serde_json::json!({"version":"1.0.0"});
        assert!(leaf_graph(&transitive).is_none());
    }

    #[test]
    fn chooses_typings_for_the_installed_minor_release() {
        let installed = Identity {
            name: "@scope/widget".to_owned(),
            version: "2.3.4".to_owned(),
        };
        assert_eq!(
            compatible_types(&installed).unwrap(),
            [
                "@types/scope__widget@~2.3.0",
                "@types/scope__widget@2",
                "@types/scope__widget@latest"
            ]
        );
    }

    #[test]
    fn only_retries_missing_companion_releases() {
        let report = br#"{"error":{"code":"ETARGET","summary":"No matching version found for @types/lodash@~4.18.0."}}"#;
        assert!(missing_release(report, "@types/lodash@~4.18.0"));
        assert!(!missing_release(report, "@types/other@~4.18.0"));
        assert!(!missing_release(
            br#"{"error":{"code":"E404"}}"#,
            "@types/lodash@~4.18.0"
        ));
    }

    #[test]
    fn accepts_scopes_ranges_and_tags() {
        assert_eq!(name("@scope/widget@next").unwrap(), "@scope/widget");
        assert_eq!(name("widget@>=1.2.0 <2").unwrap(), "widget");
        assert_eq!(name("widget").unwrap(), "widget");
        assert!(valid_subpath("feature/node"));
    }

    #[test]
    fn rejects_non_registry_specifiers() {
        for spec in [
            "file:../widget",
            "https://registry.test/pkg.tgz",
            "@s/../../pkg",
            "pkg@git+https://example.test",
            "../pkg",
            "--global",
            "pkg@",
        ] {
            assert!(name(spec).is_err(), "{spec}");
        }
        assert!(!valid_subpath("../outside"));
    }
}
