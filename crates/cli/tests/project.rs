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
    assert!(error.contains("no graindoc.json") && error.contains("--config"));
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

fn json_output(dir: &Path, args: &[&str]) -> serde_json::Value {
    let output = Command::new(env!("CARGO_BIN_EXE_grain"))
        .current_dir(dir)
        .args(args)
        .output()
        .unwrap();
    assert!(output.status.success(), "{output:?}");
    serde_json::from_slice(&output.stdout).unwrap()
}

#[test]
fn init_detects_inputs_and_never_overwrites() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    let print = ["init", "--print"];
    assert!(grain(dir, &print, false).contains("no project detected"));
    fs::write(dir.join("package.json"), "{}").unwrap();
    assert_eq!(json_output(dir, &print)["input"]["language"], "typescript");
    fs::write(dir.join("pnpm-workspace.yaml"), "packages: []").unwrap();
    assert_eq!(
        json_output(dir, &print)["input"]["language"],
        "typescript-workspace"
    );
    fs::write(dir.join("Cargo.toml"), "").unwrap();
    assert!(grain(dir, &print, false).contains("--language"));
    assert!(!dir.join("graindoc.json").exists());
    grain(dir, &["init", "--language", "rust"], true);
    let config = fs::read(dir.join("graindoc.json")).unwrap();
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&config).unwrap()["input"]["manifest"],
        "Cargo.toml"
    );
    grain(dir, &["init", "--language", "typescript"], false);
    assert_eq!(fs::read(dir.join("graindoc.json")).unwrap(), config);
}

#[test]
fn starters_use_python_metadata_or_a_prebuilt_model() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    fs::write(
        dir.join("pyproject.toml"),
        "[project]\nname='my-tools'\nversion='1.2'",
    )
    .unwrap();
    fs::create_dir_all(dir.join("src/my_tools")).unwrap();
    let python = json_output(dir, &["init", "--print"]);
    assert_eq!(python["input"]["name"], "my-tools");
    assert_eq!(python["input"]["version"], "1.2");
    assert_eq!(
        Path::new(python["input"]["source"].as_str().unwrap()),
        Path::new("src/my_tools")
    );
    fs::write(
        dir.join("saved.json"),
        r#"{"format_version":1,"packages":[]}"#,
    )
    .unwrap();
    grain(dir, &["init", "--model", "saved.json"], true);
    grain(dir, &[], true);
    assert!(dir.join("dist/api/manifest.json").is_file());
}

#[test]
fn show_config_expands_filtered_projects_without_reading_models_or_writing() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    write_config(
        dir,
        json!({"projects":["a","b"],"models":["${projectDir}/missing.json"]}),
    );
    for name in ["a", "b"] {
        write_config(
            &dir.join(name),
            json!({"extends":"../grain.json","outputs":{"graph":"dist/graph.json"}}),
        );
    }
    let shown = json_output(dir, &["run", "--show-config", "--filter", "b"]);
    assert_eq!(shown.as_array().unwrap().len(), 1);
    let base = dir.canonicalize().unwrap().join("b");
    assert_eq!(shown[0]["path"], json!(base.join("grain.json")));
    assert_eq!(
        shown[0]["config"]["models"][0],
        json!(base.join("missing.json"))
    );
    assert_eq!(
        shown[0]["config"]["outputs"]["graph"],
        json!(base.join("dist/graph.json"))
    );
    assert!(shown[0]["config"].get("projects").is_none());
    grain(dir, &["--show-config", "--update"], false);
    assert!(!base.join("dist").exists());
    write_config(
        &dir.join("a"),
        json!({"outputs":{"reports":[{"path":"report.md","minimum":"typo"}]}}),
    );
    assert!(grain(dir, &["--show-config"], false).contains("outputs.reports[0].minimum"));
}

#[test]
fn blocking_diagnostics_include_package_and_source_location() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    project(dir);
    fs::write(dir.join("model.json"),json!({"format_version":1,"packages":[{
        "id":{"ecosystem":"npm","name":"demo","version":"1"},"language":"typescript",
        "symbols":[],"exports":[],"diagnostics":[
            {"code":"first","severity":"error","message":"one","source":{"file":"api.ts","start":[3,4],"end":[3,8]}},
            {"code":"second","severity":"error","message":"two"},
            {"code":"note","severity":"warning","message":"allowed"}
        ]
    }]}).to_string()).unwrap();
    let errors = grain(dir, &[], false);
    assert!(
        errors.contains("api.ts:3:4 error[first] npm:demo@1: one"),
        "{errors}"
    );
    assert!(errors.contains("error[second]") && !errors.contains("[note]"));
}

#[test]
fn init_uses_local_schema_without_fetching_editor_metadata() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    let schema = json_output(dir, &["schema"]);
    assert!(schema["properties"]["outputs"].is_object());
    fs::write(dir.join("grain.schema.json"), schema.to_string()).unwrap();
    fs::write(dir.join("demo.py"), "def hello(): pass").unwrap();
    grain(dir, &["init", "--source", "demo.py"], true);
    let value = json_output(dir, &["--show-config"]);
    assert_eq!(value[0]["config"]["$schema"], "./grain.schema.json");
    assert_eq!(value[0]["config"]["input"]["name"], "demo");
    assert_eq!(value[0]["config"]["input"]["version"], "0.0.0");
}

#[test]
fn inspect_lists_packages_without_metadata_and_exports_without_chunks() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let model = include_str!("../../../examples/fumadocs/catalog.api.json");
    fs::write(root.join("catalog.json"), model).unwrap();
    grain(root, &["init", "--model", "catalog.json"], true);
    grain(root, &[], true);
    let packages = json_output(root, &["inspect", "--json"]);
    assert_eq!(
        packages,
        json!(["npm:@example/catalog@1.0.0", "pypi:catalog-tools@1.0.0"])
    );
    let args = [
        "inspect",
        "-p",
        "@example/catalog",
        "-s",
        "findBook",
        "--overload",
        "2",
        "--json",
    ];
    let selected = json_output(root, &args);
    assert_eq!(selected[0]["summary"], "Find a book by its ISBN.");
    assert_eq!(selected[0]["overload"], 2);
    assert_eq!(selected.as_array().unwrap().len(), 1);
    let error = grain(
        root,
        &["inspect", "-s", "findBook", "--overload", "4"],
        false,
    );
    assert!(error.contains("--overload 1") && error.contains("--overload 2"));
    assert!(grain(root, &["inspect", "-s", "Book.titl"], false).contains("Book.title"));
    assert!(grain(root, &["inspect", "-p", "unknown"], false).contains("catalog-tools"));
    fs::rename(root.join("dist/api/chunks"), root.join("hidden-chunks")).unwrap();
    let exports = json_output(root, &["inspect", "-p", "@example/catalog", "--json"]);
    assert!(
        exports
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["path"] == json!(["Book", "title"]))
    );
    assert!(
        exports
            .as_array()
            .unwrap()
            .iter()
            .all(|row| row.get("signature").is_none())
    );
    assert!(grain(root, &args, false).contains("find fragment chunks/"));
    fs::rename(root.join("dist/api/packages"), root.join("hidden-packages")).unwrap();
    assert_eq!(json_output(root, &["inspect", "--json"]), packages);
}

#[test]
fn inspect_respects_release_and_package_boundaries() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let mut model: serde_json::Value =
        serde_json::from_str(include_str!("../../../examples/fumadocs/catalog.api.json")).unwrap();
    let package = &mut model["packages"][0];
    for symbol in package["symbols"].as_array_mut().unwrap() {
        if symbol["name"] == "Book" {
            symbol["release"] = json!("beta");
        }
    }
    let mut second = package.clone();
    second["id"]["version"] = json!("2.0.0");
    second["symbols"] = json!([]);
    second["exports"] = json!([]);
    model["packages"].as_array_mut().unwrap().push(second);
    fs::write(root.join("catalog.json"), model.to_string()).unwrap();
    let error = grain(
        root,
        &["inspect", "catalog.json", "--package", "@example/catalog"],
        false,
    );
    assert!(
        error.contains("npm:@example/catalog@1.0.0")
            && error.contains("npm:@example/catalog@2.0.0")
    );
    grain(
        root,
        &["inspect", "catalog.json", "-s", "Book.title"],
        false,
    );
    grain(
        root,
        &[
            "inspect",
            "catalog.json",
            "-p",
            "npm:@example/catalog@1.0.0",
            "-s",
            "Book.title",
            "--minimum",
            "beta",
        ],
        true,
    );

    let entry = json!({"id": model["packages"][0]["id"], "meta": "packages/../../catalog.json"});
    fs::write(
        root.join("manifest.json"),
        json!({"format_version":1,"fragment_version":1,"packages":[entry]}).to_string(),
    )
    .unwrap();
    assert!(
        grain(root, &["inspect", ".", "-s", "findBook"], false)
            .contains("invalid Graindoc packages fragment path")
    );
    assert_eq!(
        json_output(root, &["metadata"])["languages"],
        json!(["rust", "typescript", "python"])
    );
}

#[test]
fn typegen_matches_project_outputs_and_indexes_without_reading_bodies() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let model = include_str!("../../../examples/fumadocs/catalog.api.json");
    fs::write(root.join("catalog.json"), model).unwrap();
    fs::write(
        root.join("grain.json"),
        json!({
            "models":["catalog.json"],
            "outputs":{"fragments":{"path":"dist/api"},"types":"src/grain.gen.ts"}
        })
        .to_string(),
    )
    .unwrap();
    grain(root, &[], true);
    let path = root.join("src/grain.gen.ts");
    let generated = fs::read_to_string(&path).unwrap();
    assert!(generated.contains(r#"["@example/catalog"]: "npm:@example/catalog@1.0.0""#));
    assert!(generated.contains(r#""Book.title": Declaration<"property">"#));
    assert!(!generated.contains("ISBN"));
    grain(
        root,
        &[
            "typegen",
            "catalog.json",
            "-o",
            "src/grain.gen.ts",
            "--check",
        ],
        true,
    );
    fs::rename(root.join("dist/api/chunks"), root.join("bodies")).unwrap();
    grain(root, &["typegen"], true);
    assert_eq!(
        fs::read_to_string(root.join("grain.gen.ts")).unwrap(),
        generated
    );
    fs::write(root.join("grain.gen.ts"), format!("{generated}\n// stale")).unwrap();
    assert!(grain(root, &["typegen", "--check"], false).contains("out of date"));
    assert!(
        fs::read_to_string(root.join("grain.gen.ts"))
            .unwrap()
            .contains("stale")
    );
    grain(root, &["typegen"], true);
    grain(root, &["typegen", "--check"], true);
    fs::write(root.join("mine.ts"), "export const foo = 1;").unwrap();
    assert!(grain(root, &["typegen", "-o", "mine.ts"], false).contains("refusing to overwrite"));
    assert_eq!(
        fs::read_to_string(root.join("mine.ts")).unwrap(),
        "export const foo = 1;"
    );
    grain(root, &["typegen", "-o", "bad.d.ts"], false);
}

#[test]
fn typegen_disambiguates_packages_and_excludes_hidden_paths() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let mut model: serde_json::Value =
        serde_json::from_str(include_str!("../../../examples/fumadocs/catalog.api.json")).unwrap();
    let pkg = &mut model["packages"][0];
    for symbol in pkg["symbols"].as_array_mut().unwrap() {
        if symbol["name"] == "Book" {
            symbol["hidden"] = json!(true);
        }
    }
    let mut external = model["packages"][1]["exports"][0].clone();
    external["path"] = json!(["alias"]);
    external["entry_point"] = json!({"path":"./conditional","conditions":["import","browser"]});
    model["packages"][0]["exports"]
        .as_array_mut()
        .unwrap()
        .push(external);
    model["packages"].as_array_mut().unwrap().push(json!({
        "id":{"ecosystem":"npm","name":"@example/catalog","version":"2.0.0"},
        "exports":[],"symbols":[]
    }));
    fs::write(root.join("model.json"), model.to_string()).unwrap();
    grain(root, &["typegen", "model.json"], true);
    let types = fs::read_to_string(root.join("grain.gen.ts")).unwrap();
    assert!(!types.contains(r#"["@example/catalog"]"#));
    assert!(types.contains(r#"["npm:@example/catalog@2.0.0"]"#));
    assert!(!types.contains("Book.title"));
    assert!(types.contains(r#""alias": Declaration<"function", never, { path: "./conditional"; conditions?: ["import","browser"] }>"#));
}

#[test]
fn graindoc_prefers_new_config_and_protects_existing_projects() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    write_config(root, json!({"models":["old.json"]}));
    assert!(grain(root, &["init", "--language", "rust"], false).contains("already exists"));
    assert!(!root.join("graindoc.json").exists());
    fs::write(root.join("graindoc.json"), r#"{"models":["new.json"]}"#).unwrap();
    let shown = json_output(root, &["--show-config"]);
    assert!(
        shown[0]["path"]
            .as_str()
            .unwrap()
            .ends_with("graindoc.json")
    );
    let primary = Command::new(env!("CARGO_BIN_EXE_graindoc"))
        .current_dir(root)
        .arg("--show-config")
        .output()
        .unwrap();
    assert!(primary.status.success());
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&primary.stdout).unwrap(),
        shown
    );
}
