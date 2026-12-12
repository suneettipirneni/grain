use std::{fs, path::Path, process::Command};

use serde_json::json;

fn grain(directory: &Path, args: &[&str], success: bool) -> String {
    let output = Command::new(env!("CARGO_BIN_EXE_grain"))
        .current_dir(directory)
        .args(args)
        .output()
        .unwrap();
    assert_eq!(output.status.success(), success, "{args:?}: {output:?}");
    String::from_utf8(output.stderr).unwrap()
}

fn project(root: &Path) {
    fs::write(
        root.join("model.json"),
        json!({"format_version": 1, "packages": []}).to_string(),
    )
    .unwrap();
    fs::write(
        root.join("grain.json"),
        json!({
            "models": ["model.json"],
            "outputs": {"model": {"path": "dist/api.json"}}
        })
        .to_string(),
    )
    .unwrap();
}

#[test]
fn default_and_run_find_the_nearest_project_and_resolve_inherited_paths() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let package = root.join("packages/ui");
    let src = package.join("src");
    fs::create_dir_all(&src).unwrap();
    fs::create_dir(root.join(".git")).unwrap();
    project(root);
    grain(&src, &[], true);
    assert!(root.join("dist/api.json").is_file());
    assert!(!src.join("dist").exists());

    fs::write(
        package.join("grain.json"),
        json!({
            "extends": "../../grain.json",
            "outputs": {"reports": [{"path": "review.md", "baseline": "approved.md"}]}
        })
        .to_string(),
    )
    .unwrap();
    assert!(grain(&src, &["run"], false).contains("API report missing"));
    assert!(package.join("review.md").is_file());
    assert!(!package.join("approved.md").exists());
    grain(&src, &["--update"], true);
    assert_eq!(
        fs::read(package.join("approved.md")).unwrap(),
        fs::read(package.join("review.md")).unwrap()
    );
    grain(&package, &[], true);
}

#[test]
fn explicit_paths_bypass_discovery_and_other_commands_ignore_broken_projects() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let child = root.join("child");
    fs::create_dir(&child).unwrap();
    project(root);
    fs::write(child.join("grain.json"), "{").unwrap();
    assert!(grain(&child, &[], false).contains("grain.json"));
    grain(&child, &["metadata"], true);
    grain(&child, &["--help"], true);
    grain(&child, &["--config", "missing.json"], false);
    assert!(!root.join("dist").exists());
    grain(&child, &["-c", "../grain.json"], true);
    assert!(root.join("dist/api.json").is_file());
    grain(
        &child,
        &["run", "--config", "../grain.json", "--update"],
        true,
    );
}

#[test]
fn discovery_stops_at_a_git_worktree_boundary() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    project(root);
    let child = root.join("worktree");
    fs::create_dir(&child).unwrap();
    fs::write(child.join(".git"), "gitdir: ../.git/worktrees/example").unwrap();
    let error = grain(&child, &[], false);
    assert!(error.contains("no grain.json") && error.contains("--config"));
    assert!(!root.join("dist").exists());
}

#[test]
fn rust_project_validates_feature_selection_before_running_cargo() {
    let temp = tempfile::tempdir().unwrap();
    fs::write(
        temp.path().join("grain.json"),
        json!({"input": {
            "language": "rust", "manifest": "Cargo.toml",
            "features": ["extra"], "all_features": true,
            "no_default_features": true, "target": "wasm32-unknown-unknown", "unlocked": true
        }})
        .to_string(),
    )
    .unwrap();
    assert!(grain(temp.path(), &[], false).contains("features or all_features"));
}

#[test]
fn project_warning_policy_preserves_outputs_and_report_settings() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    fs::write(
        root.join("model.json"),
        json!({"format_version": 1, "packages": [{
            "id": {"ecosystem": "npm", "name": "demo", "version": "1.0.0"},
            "language": "typescript", "symbols": [], "exports": [],
            "diagnostics": [{"code": "demo-warning", "severity": "warning", "message": "test"}]
        }]})
        .to_string(),
    )
    .unwrap();
    fs::write(
        root.join("grain.json"),
        json!({
            "models": ["model.json"], "deny_warnings": true,
            "outputs": {"reports": [
                {"path": "full.md"}, {"path": "quiet.md", "no_diagnostics": true}
            ]}
        })
        .to_string(),
    )
    .unwrap();
    assert!(grain(root, &[], false).contains("demo-warning"));
    assert!(
        fs::read_to_string(root.join("full.md"))
            .unwrap()
            .contains("demo-warning")
    );
    assert!(
        !fs::read_to_string(root.join("quiet.md"))
            .unwrap()
            .contains("demo-warning")
    );
}

fn write_config(dir: &Path, config: serde_json::Value) {
    fs::create_dir_all(dir).unwrap();
    fs::write(dir.join("grain.json"), config.to_string()).unwrap();
}

fn listed(dir: &Path, args: &[&str]) -> Vec<String> {
    let output = Command::new(env!("CARGO_BIN_EXE_grain"))
        .current_dir(dir)
        .arg("--list")
        .args(args)
        .output()
        .unwrap();
    assert!(output.status.success(), "{output:?}");
    String::from_utf8(output.stdout)
        .unwrap()
        .lines()
        .map(|line| line.replace('\\', "/"))
        .collect()
}

#[test]
fn workspace_defaults_apply_per_member_even_when_run_from_a_subdirectory() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    write_config(
        root,
        json!({
            "projects": ["packages/*", "packages/ui/grain.json"],
            "models": ["${projectDir}/model.json"],
            "outputs": {
                "model": {"path": "${projectDir}/dist/api.json"},
                "reports": [{"path":"${projectDir}/report.md", "baseline":"${projectDir}/approved.md"}]
            }
        }),
    );
    for name in ["ui", "core"] {
        let package = root.join("packages").join(name);
        fs::create_dir_all(package.join("src")).unwrap();
        project(&package);
        write_config(&package, json!({"extends":"../../grain.json"}));
    }
    fs::create_dir(root.join("packages/unconfigured")).unwrap();
    write_config(&root.join("packages/node_modules"), json!({"invalid":true}));
    assert_eq!(
        listed(root, &[]),
        ["packages/core/grain.json", "packages/ui/grain.json"]
    );
    let ui = root.join("packages/ui");
    let core = root.join("packages/core");
    assert!(!core.join("dist").exists() && !ui.join("dist").exists());
    grain(root, &["run", "--filter", "ui", "--update"], true);
    assert!(ui.join("approved.md").is_file() && ui.join("dist/api.json").is_file());
    assert!(!core.join("approved.md").exists() && !core.join("dist").exists());
    grain(&ui.join("src"), &[], true);
    assert!(!core.join("dist").exists());
    grain(root, &["--update"], true);
    grain(root, &[], true);
    assert!(core.join("dist/api.json").is_file() && core.join("approved.md").is_file());
    assert!(!root.join("dist").exists());
}

#[test]
fn nested_workspaces_and_repeated_flags_preserve_order_and_reject_ambiguous_filters() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    write_config(root, json!({"projects":["tools", "packages/*/grain.json"]}));
    write_config(&root.join("tools"), json!({"projects":["api"]}));
    for dir in ["tools/api", "packages/api", "packages/ui"] {
        let member = root.join(dir);
        fs::create_dir_all(&member).unwrap();
        project(&member);
    }
    assert_eq!(
        listed(root, &["--filter", "ui", "--filter", "tools/api"]),
        ["tools/api/grain.json", "packages/ui/grain.json"]
    );
    assert_eq!(
        listed(
            root,
            &[
                "-c",
                "packages/ui/grain.json",
                "-c",
                "tools/grain.json",
                "-c",
                "packages/ui/grain.json"
            ]
        ),
        ["packages/ui/grain.json", "tools/api/grain.json"]
    );
    assert!(grain(root, &["--filter", "api"], false).contains("ambiguous"));
    assert!(grain(root, &["--filter", "missing"], false).contains("no project matches"));
    assert!(!root.join("tools/api/dist").exists());
    grain(root, &["--filter", "packages/api/grain.json"], true);
    assert!(root.join("packages/api/dist/api.json").is_file());
    assert!(!root.join("packages/ui/dist").exists());
}

#[test]
fn workspace_errors_prevent_writes_before_the_first_project() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let first = root.join("first");
    let second = root.join("second");
    fs::create_dir(&first).unwrap();
    project(&first);
    write_config(root, json!({"projects":["first","second"]}));
    write_config(&second, json!({"projects":[".."]}));
    assert!(grain(root, &[], false).contains("project cycle"));
    write_config(
        &second,
        json!({"models":["model.json"], "outputs":{"metadata":"../first/dist/api.json"}}),
    );
    let error = grain(root, &[], false);
    assert!(
        error.contains("output conflict") && error.contains("first") && error.contains("second")
    );
    write_config(&second, json!({"projects":["*/grain.json"]}));
    assert!(grain(root, &[], false).contains("no configs match"));
    write_config(&second, json!({"models":[]}));
    assert!(grain(root, &[], false).contains("configure input"));
    assert!(!first.join("dist").exists());
}
