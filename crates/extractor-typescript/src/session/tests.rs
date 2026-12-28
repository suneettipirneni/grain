use super::*;
use crate::TypeScriptExtractor;
use grain_core::Extractor;
use std::{fs, path::Path};

fn options(root: &Path) -> TypeScriptOptions {
    TypeScriptOptions {
        manifest: root.join("package.json"),
        entry: None,
        tsconfig: None,
        typescript: Some(
            std::env::var_os("GRAIN_TYPESCRIPT")
                .map(Into::into)
                .unwrap_or_else(|| {
                    Path::new(env!("CARGO_MANIFEST_DIR"))
                        .join("../../node_modules/grain-typescript")
                }),
        ),
        bundle: vec![],
        entry_points: vec![],
    }
}

#[test]
fn same_width_documentation_and_structural_edits_match_fresh() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    let mut options = options(root);
    options.typescript =
        Some(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../node_modules/grain-typescript"));
    fs::write(
        &options.manifest,
        r#"{"name":"prose","version":"1.0.0","types":"index.d.ts"}"#,
    )
    .unwrap();
    let entry = root.join("index.d.ts");
    let initial = "export interface Other { count: number; }\n/** First text */\nexport interface Item { value: Other; }\n";
    fs::write(&entry, initial).unwrap();
    let mut session = TypeScriptSession::new(options.clone()).unwrap();
    let first = parity(&mut session, &options, false);
    for wording in ["Other text", "Third text", "First text"] {
        fs::write(&entry, initial.replace("First text", wording)).unwrap();
        let package = parity(&mut session, &options, false);
        assert_eq!(package == first, wording == "First text");
        parity(&mut session, &options, true);
    }
    // Equal length doesn't make a semantic edit eligible, even with prose.
    let changed = initial
        .replace("number", "string")
        .replace("First text", "Other text");
    fs::write(&entry, &changed).unwrap();
    parity(&mut session, &options, false);
    fs::write(root.join("pnpm-lock.yaml"), "lockfileVersion: '9.0'\n").unwrap();
    fs::write(&entry, changed.replace("Other text", "Third text")).unwrap();
    parity(&mut session, &options, false);
}
fn parity(session: &mut TypeScriptSession, options: &TypeScriptOptions, reused: bool) -> Vec<u8> {
    let result = session.extract().unwrap();
    assert_eq!(result.reused, reused);
    let actual = serde_json::to_vec(&result.extraction.package).unwrap();
    let fresh = TypeScriptExtractor.extract(options).unwrap();
    assert_eq!(actual, serde_json::to_vec(&fresh.package).unwrap());
    actual
}

#[test]
fn declaration_shortcuts_preserve_binding_groups_and_wildcard_order() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let options = options(root);
    fs::write(
        &options.manifest,
        r#"{"name":"bindings","version":"1.0.0","types":"index.d.ts"}"#,
    )
    .unwrap();
    fs::write(
        root.join("index.d.ts"),
        r#"
            export * from "./values";
            export type * from "./barrel";
            "#,
    )
    .unwrap();
    fs::write(
        root.join("barrel.d.ts"),
        r#"
            export * from "./values";
            export declare class HiddenValue {}
            "#,
    )
    .unwrap();
    fs::write(
        root.join("values.d.ts"),
        r#"
            export declare class Value {}
            export interface Simple<T> { value: T; other: Value; }
            export interface Merged { value: string; }
            export interface Merged { value: string; }
            export interface Mixed { read(): string; read(id: number): string; "key": Value; }
            "#,
    )
    .unwrap();
    let package = TypeScriptExtractor.extract(&options).unwrap().package;
    let type_only = |name: &str| {
        package
            .exports
            .iter()
            .find(|e| e.path == [name])
            .unwrap()
            .type_only
    };
    assert!(!type_only("Value"));
    assert!(type_only("HiddenValue"));
    let overloads = |owner: &str, name: &str| {
        package
            .symbols
            .iter()
            .filter(|s| s.path == [owner, name])
            .map(|s| s.overload)
            .collect::<Vec<_>>()
    };
    assert_eq!(overloads("Simple", "value"), [None]);
    assert_eq!(overloads("Merged", "value"), [Some(1), Some(2)]);
    assert_eq!(overloads("Mixed", "read"), [Some(1), Some(2)]);
}

#[test]
fn empty_dom_fallbacks_follow_the_active_library_and_preserve_owned_types() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let mut options = options(root);
    fs::write(
        &options.manifest,
        r#"{"name":"shims","version":"1.0.0","types":"index.d.ts"}"#,
    )
    .unwrap();
    fs::write(
        root.join("global.d.ts"),
        r#"
            interface Element {}
            interface HTMLElement extends Element {}
            interface HTMLInputElement extends HTMLElement {}
            interface Widget extends HTMLElement {}
        "#,
    )
    .unwrap();
    fs::write(
        root.join("index.d.ts"),
        r#"/// <reference path="./global.d.ts" />
            export function render(input: HTMLInputElement): Widget;
            export interface Custom { leaf: string }
            export interface Box<T> { café?: T; other?: T; }
            export interface Derived extends Box<Custom> {}
        "#,
    )
    .unwrap();
    let config = root.join("tsconfig.json");
    options.tsconfig = Some(config.clone());
    fs::write(&config, r#"{"compilerOptions":{"strict":true}}"#).unwrap();
    let package = TypeScriptExtractor.extract(&options).unwrap().package;
    let find = |name: &str| package.symbols.iter().find(|s| s.name == name);
    assert!(find("HTMLInputElement").is_none());
    assert!(
        find("render")
            .unwrap()
            .signature
            .references
            .iter()
            .any(|r| r.path == ["HTMLInputElement"]
                && r.package.as_ref().is_some_and(|p| p.name == "typescript"))
    );
    assert!(!find("Widget").unwrap().inherited_members.is_empty());
    let properties = &find("Derived").unwrap().inherited_members;
    assert_eq!(properties.len(), 2);
    for member in properties {
        let signature = member.signature.as_ref().unwrap();
        let reference = signature
            .excerpt_references
            .iter()
            .find(|r| r.spelling == "Custom")
            .unwrap();
        let [start, end] = reference.span.unwrap();
        assert_eq!(&signature.text[start..end], "Custom");
        assert_eq!(
            reference.reference.target.as_ref(),
            Some(&find("Custom").unwrap().id)
        );
    }
    fs::write(&config, r#"{"compilerOptions":{"lib":["ES2022"]}}"#).unwrap();
    let package = TypeScriptExtractor.extract(&options).unwrap().package;
    assert!(package.symbols.iter().any(|s| s.name == "HTMLInputElement"));
}

#[test]
fn inherited_property_batches_keep_their_owner_and_export_path() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let options = options(root);
    fs::write(
        &options.manifest,
        r#"{"name":"property-batches","version":"1.0.0","types":"index.d.ts"}"#,
    )
    .unwrap();
    fs::write(
        root.join("index.d.ts"),
        r#"
            export interface Box<T> { value: T; other: T; }
            export interface Numbers extends Box<number> {}
            export interface Words extends Box<string> {}
            export declare class Row<T> { public field: T; private secret: T; }
            export type { Row as Alias };
        "#,
    )
    .unwrap();
    let package = TypeScriptExtractor.extract(&options).unwrap().package;
    for (name, expected) in [("Numbers", "number"), ("Words", "string")] {
        let symbol = package.symbols.iter().find(|s| s.name == name).unwrap();
        assert_eq!(symbol.inherited_members.len(), 2);
        for member in &symbol.inherited_members {
            assert_eq!(
                member.signature.as_ref().unwrap().result.as_deref(),
                Some(expected)
            );
        }
    }
    let alias = package
        .exports
        .iter()
        .find(|e| e.path == ["Alias", "field"])
        .unwrap();
    let field = package
        .exports
        .iter()
        .find(|e| e.path == ["Row", "field"])
        .unwrap();
    assert!(alias.type_only && !field.type_only);
    assert_eq!(alias.target.target, field.target.target);
    assert!(
        !package
            .exports
            .iter()
            .any(|e| matches!(e.path.last().map(String::as_str), Some("secret" | "T")))
    );
}

#[test]
fn batched_declaration_entries_keep_their_own_exports() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let mut options = options(root);
    fs::write(
        &options.manifest,
        r#"{"name":"entry-batches","version":"1.0.0"}"#,
    )
    .unwrap();
    fs::write(root.join("index.d.ts"), "export * from './item0';").unwrap();
    options.entry_points = (0..67)
        .map(|i| {
            let file = root.join(format!("item{i}.d.ts"));
            fs::write(&file, format!("export declare const value{i}: number;")).unwrap();
            crate::TypeScriptEntry {
                route: grain_model::EntryPoint {
                    path: format!("./item{i}"),
                    conditions: vec![],
                },
                file,
            }
        })
        .collect();
    let package = TypeScriptExtractor.extract(&options).unwrap().package;
    for (i, entry) in options.entry_points.iter().enumerate() {
        let paths: Vec<_> = package
            .exports
            .iter()
            .filter(|item| !item.path.is_empty() && item.entry_point.as_ref() == Some(&entry.route))
            .map(|item| item.path.join("."))
            .collect();
        assert_eq!(paths, [format!("value{i}")]);
    }
}

#[test]
fn one_shot_bridge_accepts_large_entry_point_lists() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let mut options = options(root);
    fs::write(
        &options.manifest,
        r#"{"name":"many-routes","version":"1.0.0"}"#,
    )
    .unwrap();
    let file = root.join("index.d.ts");
    fs::write(&file, "export declare const value: number;").unwrap();
    // Exceed even a 1 MiB argv budget without writing thousands of files.
    let prefix = "segment/".repeat(84);
    options.entry_points = (0..1600)
        .map(|i| crate::TypeScriptEntry {
            route: grain_model::EntryPoint {
                path: format!("./{prefix}{i}"),
                conditions: vec![],
            },
            file: file.clone(),
        })
        .collect();
    let package = TypeScriptExtractor.extract(&options).unwrap().package;
    let routes: std::collections::BTreeSet<_> = package
        .exports
        .iter()
        .filter(|e| e.path == ["value"])
        .filter_map(|e| e.entry_point.as_ref())
        .collect();
    assert_eq!(routes.len(), options.entry_points.len());
    assert!(
        options
            .entry_points
            .iter()
            .all(|entry| routes.contains(&entry.route))
    );
}

#[test]
fn namespace_reexports_share_only_the_same_declaration_across_routes() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let mut options = options(root);
    fs::write(&options.manifest, r#"{"name":"namespaces","version":"1.0.0","types":"index.d.ts",
            "exports":{"./mini":"./mini.d.ts","./v4-mini":"./mini.d.ts","./v4/mini":"./other.d.ts"}}"#).unwrap();
    fs::write(
        root.join("index.d.ts"),
        "export * as core from './classic';",
    )
    .unwrap();
    fs::write(
        root.join("classic.d.ts"),
        "export declare const classic: string;",
    )
    .unwrap();
    fs::write(root.join("mini.d.ts"), "export * from './external';").unwrap();
    fs::write(root.join("other.d.ts"), "export * from './external';").unwrap();
    fs::write(
        root.join("external.d.ts"),
        "export * as core from './shared';",
    )
    .unwrap();
    fs::write(
        root.join("shared.d.ts"),
        "export declare const value: number;",
    )
    .unwrap();
    options.entry_points = crate::TypeScriptManifest::read(&options.manifest)
        .unwrap()
        .named_entries(&options.manifest)
        .unwrap();
    let mut session = TypeScriptSession::new(options.clone()).unwrap();
    parity(&mut session, &options, false);
    let extraction = session.extract().unwrap().extraction;
    let mut model = grain_core::model(vec![extraction.package.clone()]);
    grain_core::link(&mut model, &extraction.dependencies, &Default::default()).unwrap();
    let package = &model.packages[0];
    let target = |route: Option<&str>, path: &[&str]| {
        package
            .exports
            .iter()
            .find(|e| e.entry_point.as_ref().map(|p| p.path.as_str()) == route && e.path == path)
            .unwrap()
            .target
            .target
            .as_ref()
            .unwrap()
    };
    let mini = target(Some("./mini"), &["core"]);
    assert_ne!(mini, target(None, &["core"]));
    for route in ["./v4-mini", "./v4/mini"] {
        assert_eq!(target(Some(route), &["core"]), mini);
        assert_eq!(
            target(Some(route), &["core", "value"]),
            target(Some("./mini"), &["core", "value"])
        );
    }
}

#[test]
fn session_reuses_results_and_invalidates_complete_inputs() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    fs::write(
        root.join("package.json"),
        r#"{"name":"session-fixture","version":"1.0.0","types":"index.d.ts"}"#,
    )
    .unwrap();
    let source = root.join("index.d.ts");
    fs::write(&source, "import { Base } from 'dependency'; export interface Value extends Base<string> { local: number; }").unwrap();
    let dep = root.join("node_modules/dependency");
    fs::create_dir_all(&dep).unwrap();
    fs::write(
        dep.join("package.json"),
        r#"{"name":"dependency","version":"1.0.0","types":"index.d.ts"}"#,
    )
    .unwrap();
    fs::write(
        dep.join("index.d.ts"),
        "export interface Base<T> { value: T; }",
    )
    .unwrap();
    let options = options(root);
    let mut session = TypeScriptSession::new(options.clone()).unwrap();
    let before = parity(&mut session, &options, false);
    let a = session.extract().unwrap();
    let b = session.extract().unwrap();
    assert!(a.reused && b.reused && Arc::ptr_eq(&a.extraction, &b.extraction));
    drop((a, b));
    let refreshed = session.refresh().unwrap();
    assert!(!refreshed.reused && refreshed.compiler_reused);
    drop(refreshed);
    // Same-size edit with restored mtime still invalidates the content hash.
    let modified = fs::metadata(&source).unwrap().modified().unwrap();
    fs::write(&source, "import { Base } from 'dependency'; export interface Value extends Base<string> { local: string; }").unwrap();
    FileForTimes::restore(&source, modified);
    assert_ne!(before, parity(&mut session, &options, false));
    parity(&mut session, &options, true);
    fs::write(
        dep.join("index.d.ts"),
        "export interface Base<T> { value: T; added: boolean; }",
    )
    .unwrap();
    parity(&mut session, &options, false);
    fs::write(root.join("tsconfig.json"), r#"{"extends":"./base.json"}"#).unwrap();
    fs::write(
        root.join("base.json"),
        r#"{"compilerOptions":{"strict":true}}"#,
    )
    .unwrap();
    parity(&mut session, &options, false);
    fs::write(
        root.join("base.json"),
        r#"{"compilerOptions":{"strict":false}}"#,
    )
    .unwrap();
    parity(&mut session, &options, false);
    // A failed relative resolution must be invalidated by file creation.
    fs::write(&source, "export { Added } from './missing';").unwrap();
    parity(&mut session, &options, false);
    parity(&mut session, &options, true);
    fs::write(
        root.join("missing.d.ts"),
        "export interface Added { value: number; }",
    )
    .unwrap();
    parity(&mut session, &options, false);
    fs::remove_file(root.join("missing.d.ts")).unwrap();
    parity(&mut session, &options, false);
    fs::write(root.join("pnpm-lock.yaml"), "lockfileVersion: '9.0'\n").unwrap();
    parity(&mut session, &options, false);
    fs::write(root.join("tsconfig.json"), "{ invalid json").unwrap();
    parity(&mut session, &options, false);
    // A failed request cannot leave a reusable stale model behind.
    fs::remove_file(&source).unwrap();
    assert!(session.extract().is_err());
    fs::write(&source, "export interface Restored { value: bigint; }").unwrap();
    parity(&mut session, &options, false);
    session.close();
    session.close();
    assert!(!session.extract().unwrap().compiler_reused);
}
struct FileForTimes;
impl FileForTimes {
    fn restore(path: &Path, modified: std::time::SystemTime) {
        fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_times(fs::FileTimes::new().set_modified(modified))
            .unwrap();
    }
}
#[cfg(unix)]
#[test]
fn symlinks_maps_and_configuration_resolution_are_safe() {
    use std::os::unix::fs::symlink;
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    fs::write(
        root.join("package.json"),
        r#"{"name":"resolution","version":"1.0.0","types":"index.d.ts"}"#,
    )
    .unwrap();
    fs::write(root.join("index.d.ts"), "export { Value } from 'dep';").unwrap();
    fs::create_dir(root.join("node_modules")).unwrap();
    for (name, ty) in [("a", "string"), ("b", "number")] {
        fs::create_dir(root.join(name)).unwrap();
        fs::write(
            root.join(name).join("package.json"),
            r#"{"name":"dep","version":"1.0.0","types":"index.d.ts"}"#,
        )
        .unwrap();
        fs::write(
            root.join(name).join("index.d.ts"),
            format!("export interface Value {{ value: {ty}; }}"),
        )
        .unwrap();
    }
    symlink(root.join("a"), root.join("node_modules/dep")).unwrap();
    let mut options = options(root);
    // Pinning through a symlink must also invalidate compiler identity.
    let compiler = root.join("compiler");
    symlink(
        options.typescript.as_ref().unwrap().canonicalize().unwrap(),
        &compiler,
    )
    .unwrap();
    options.typescript = Some(compiler.clone());
    let mut session = TypeScriptSession::new(options.clone()).unwrap();
    parity(&mut session, &options, false);
    fs::remove_file(root.join("node_modules/dep")).unwrap();
    symlink(root.join("b"), root.join("node_modules/dep")).unwrap();
    parity(&mut session, &options, false);
    // Changing the resolved package entry must not leave resolver state stale.
    fs::write(
        root.join("b/other.d.ts"),
        "export interface Value { other: bigint; }",
    )
    .unwrap();
    fs::write(
        root.join("b/package.json"),
        r#"{"name":"dep","version":"1.0.0","types":"other.d.ts"}"#,
    )
    .unwrap();
    parity(&mut session, &options, false);
    fs::write(
        root.join("index.d.ts"),
        "export interface Value { value: string; }\n//# sourceMappingURL=index.d.ts.map\n",
    )
    .unwrap();
    parity(&mut session, &options, false);
    fs::write(
        root.join("original.ts"),
        "export interface Value { value: string; }",
    )
    .unwrap();
    fs::write(
        root.join("index.d.ts.map"),
        r#"{"version":3,"sources":["original.ts"],"names":[],"mappings":"AAAA,wCAAwC"}"#,
    )
    .unwrap();
    // Compilers differ in which maps they accept; reuse must still be
    // invalidated, and each result must match that compiler's fresh output.
    parity(&mut session, &options, false);
    fs::write(
        root.join("index.d.ts.map"),
        r#"{"version":3,"sources":["original.ts"],"names":[],"mappings":"AACA,wCAAwC"}"#,
    )
    .unwrap();
    parity(&mut session, &options, false);
    // Inherited TSDoc configuration is reusable, but resolver inputs
    // require a worker restart when they change.
    fs::write(
        root.join("tsdoc.json"),
        r#"{"extends":["./base-doc.json"]}"#,
    )
    .unwrap();
    fs::write(root.join("base-doc.json"), "{}").unwrap();
    parity(&mut session, &options, false);
    assert!(session.extract().unwrap().reused);
    fs::write(
        root.join("base-doc.json"),
        r#"{"tagDefinitions":[{"tagName":"@custom","syntaxKind":"block"}]}"#,
    )
    .unwrap();
    parity(&mut session, &options, false);
    let docs_package = root.join("node_modules/doc-config");
    fs::create_dir(&docs_package).unwrap();
    fs::write(
        docs_package.join("package.json"),
        r#"{"name":"doc-config","exports":{".":"./a.json"}}"#,
    )
    .unwrap();
    fs::write(docs_package.join("a.json"), "{}").unwrap();
    fs::write(
        docs_package.join("b.json"),
        r#"{"tagDefinitions":[{"tagName":"@custom","syntaxKind":"block"}]}"#,
    )
    .unwrap();
    fs::write(root.join("tsdoc.json"), r#"{"extends":["doc-config"]}"#).unwrap();
    parity(&mut session, &options, false);
    parity(&mut session, &options, true);
    fs::write(
        docs_package.join("package.json"),
        r#"{"name":"doc-config","exports":{".":"./b.json"}}"#,
    )
    .unwrap();
    let changed = session.extract().unwrap();
    assert!(!changed.reused && !changed.compiler_reused);
    parity(&mut session, &options, true);
    fs::remove_file(root.join("tsdoc.json")).unwrap();
    parity(&mut session, &options, false);
    let actual = fs::read_link(&compiler).unwrap();
    let alias = root.join("compiler-alias");
    fs::create_dir(&alias).unwrap();
    let mut manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(actual.join("package.json")).unwrap()).unwrap();
    if let Some(exports) = manifest
        .get_mut("exports")
        .and_then(|value| value.as_object_mut())
    {
        for value in exports.values_mut() {
            if let Some(relative) = value.as_str() {
                *value = serde_json::json!(actual.join(relative));
            }
        }
    }
    if let Some(main) = manifest.get_mut("main") {
        *main = serde_json::json!(actual.join(main.as_str().unwrap()));
    }
    fs::write(
        alias.join("package.json"),
        serde_json::to_vec(&manifest).unwrap(),
    )
    .unwrap();
    fs::remove_file(&compiler).unwrap();
    symlink(alias, &compiler).unwrap();
    let result = session.extract().unwrap();
    assert!(!result.reused && !result.compiler_reused);
    assert_eq!(
        serde_json::to_vec(&result.extraction.package).unwrap(),
        serde_json::to_vec(&TypeScriptExtractor.extract(&options).unwrap().package).unwrap()
    );
}

#[cfg(unix)]
#[test]
fn input_observations_cover_symlink_kinds_and_probe_races() {
    let dir = tempfile::tempdir().unwrap();
    let script = r#"
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = process.argv[2];
const file = name => path.join(root, name);
fs.writeFileSync(file('target-file'), 'value');
fs.mkdirSync(file('target-directory'));
fs.symlinkSync(file('target-file'), file('link'));
// Deterministically insert edits between the real probe and its caller.
const exists = fs.existsSync, read = fs.readFileSync, list = fs.readdirSync, stat = fs.statSync;
fs.existsSync = function(name) {
  const result = exists(name);
  if (name === file('exists-race') && !result) fs.writeFileSync(name, 'created');
  return result;
};
fs.readFileSync = function(name, ...args) {
  try { return read(name, ...args); }
  catch (error) { if (name === file('read-race')) fs.writeFileSync(name, 'created'); throw error; }
};
fs.readdirSync = function(name, ...args) {
  const result = list(name, ...args);
  if (name === file('listing-race')) fs.writeFileSync(path.join(name, 'new.d.ts'), 'created');
  return result;
};
fs.statSync = function(name, ...args) {
  const result = stat(name, ...args);
  if (name === file('stat-race') && !result) fs.writeFileSync(name, 'created');
  return result;
};
const tracker = require(process.argv[1]).inputs();
tracker.begin();
tracker.callbacks({useOS:0,error:1}).getAccessibleEntries(root);
const before = tracker.end();
assert(tracker.matches(before.observations));
fs.unlinkSync(file('link'));
fs.symlinkSync(file('target-directory'), file('link'));
assert(!tracker.matches(before.observations), 'symlink target kind must invalidate native listings');
for (const probe of [
  () => assert.equal(fs.existsSync(file('exists-race')), false),
  () => assert.throws(() => fs.readFileSync(file('read-race'))),
  () => { fs.mkdirSync(file('listing-race')); assert.equal(fs.readdirSync(file('listing-race')).length, 0); },
  () => assert.equal(fs.statSync(file('stat-race'), {throwIfNoEntry:false}), undefined),
]) {
  tracker.begin(); probe(); const capture = tracker.end();
  assert(!tracker.matches(capture.observations), 'record actual probe results across concurrent file creation');
}
"#;
    let output = Command::new("node")
        .arg("-e")
        .arg(script)
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("src/compiler/inputs.cjs"))
        .arg(dir.path())
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

#[test]
fn worker_failure_and_recycling_release_sessions() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(
        dir.path().join("package.json"),
        r#"{"name":"recycle","version":"1.0.0","types":"index.d.ts"}"#,
    )
    .unwrap();
    fs::write(
        dir.path().join("index.d.ts"),
        "export interface Value { value: string; }",
    )
    .unwrap();
    let mut session = TypeScriptSession::new(options(dir.path())).unwrap();
    for index in 0..34 {
        let result = session.refresh().unwrap();
        assert!(!result.reused);
        assert_eq!(result.compiler_reused, index != 0 && index != 32);
    }
    let Backend::Bridge(Some(Ready {
        compiler: worker, ..
    })) = &mut session.backend
    else {
        panic!("expected a live compiler");
    };
    worker.child.kill().unwrap();
    worker.child.wait().unwrap();
    assert!(session.extract().is_err());
    assert!(matches!(session.backend, Backend::Bridge(None)));
    assert!(!session.extract().unwrap().compiler_reused);
    session.close();
    assert!(matches!(session.backend, Backend::Bridge(None)));
}
