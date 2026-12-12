use grain_site::{BuildOptions, Settings, build};
use std::{fs, path::Path};
fn write(root: &Path, path: &str, text: &str) {
    let p = root.join(path);
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(p, text).unwrap();
}
fn options(root: &Path) -> BuildOptions {
    BuildOptions {
        site: Settings {
            content: root.join("docs"),
            output: root.join("out"),
            ..Default::default()
        },
        drafts: false,
        preview: false,
        config_inputs: vec![],
        watch_inputs: vec![],
        watch_listings: vec![],
        api: None,
        cache: Some(root.join("cache")),
        jobs: 3,
    }
}
fn clean_parity(options: &BuildOptions) -> grain_site::BuiltSite {
    let site = build(options).unwrap();
    let mut clean = options.clone();
    clean.cache = None;
    clean.jobs = 1;
    assert_eq!(
        site.artifacts,
        build(&clean).unwrap().artifacts,
        "incremental and clean artifacts differ"
    );
    site
}
#[test]
fn prose_includes_and_cache_damage_reuse_only_valid_results() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    write(root, "docs/index.md", "# Home\n\nOriginal prose.\n");
    write(
        root,
        "docs/a.md",
        "# A\n\n<!-- grain:include _includes/shared.md -->\n",
    );
    write(
        root,
        "docs/b.md",
        "# B\n\n<!-- grain:include _includes/shared.md -->\n",
    );
    write(root, "docs/c.md", "# C\n\nIndependent.\n");
    write(root, "docs/_includes/shared.md", "Shared prose.\n");
    let opts = options(root);
    assert_eq!(clean_parity(&opts).report.rendered_pages, 4);
    assert_eq!(clean_parity(&opts).report.reused_pages, 4);
    write(root, "docs/index.md", "# Home\n\nChanged prose.\n");
    let changed = clean_parity(&opts);
    assert_eq!(changed.report.rendered_pages, 1);
    assert_eq!(changed.report.reused_pages, 3);
    write(root, "docs/_includes/shared.md", "New shared prose.\n");
    let changed = clean_parity(&opts);
    assert_eq!(changed.report.rendered_pages, 2);
    assert_eq!(changed.report.reused_pages, 2);
    assert!(
        changed
            .report
            .tasks
            .iter()
            .filter(|t| t.reason.contains("changed inputs"))
            .all(|t| t.reason.contains("_includes/shared.md"))
    );
    let cache = grain_build::Cache::new(root.join("cache/pages"));
    fs::write(cache.path("page:c.md"), "{interrupted").unwrap();
    let recovered = clean_parity(&opts);
    assert_eq!(recovered.report.rendered_pages, 1);
    assert!(
        recovered
            .report
            .tasks
            .iter()
            .any(|t| t.reason.contains("corrupt"))
    );
    // Valid JSON with an altered payload is also rejected by the content digest.
    let p = cache.path("page:c.md");
    let mut entry: serde_json::Value = serde_json::from_slice(&fs::read(&p).unwrap()).unwrap();
    entry["payload"] = serde_json::Value::String("{}".into());
    fs::write(p, serde_json::to_vec(&entry).unwrap()).unwrap();
    assert_eq!(clean_parity(&opts).report.rendered_pages, 1);
}
#[test]
fn graph_changes_fail_closed_and_recover_without_stale_success() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    let mut opts = options(root);
    write(
        root,
        "docs/index.md",
        "# Home\n\n[Topic](topic.md#details)\n",
    );
    write(root, "docs/topic.md", "# Topic\n\n## Details\n\nHello.\n");
    clean_parity(&opts);
    write(root, "docs/topic.md", "# Topic\n\n## Renamed\n");
    assert!(build(&opts).is_err());
    assert!(build(&opts).is_err());
    write(
        root,
        "docs/index.md",
        "# Home\n\n[Topic](topic.md#renamed)\n",
    );
    clean_parity(&opts);
    fs::rename(root.join("docs/topic.md"), root.join("docs/moved.md")).unwrap();
    assert!(build(&opts).is_err());
    write(
        root,
        "docs/index.md",
        "# Home\n\n[Topic](moved.md#renamed)\n",
    );
    clean_parity(&opts);
    fs::remove_file(root.join("docs/moved.md")).unwrap();
    assert!(build(&opts).is_err());
    write(root, "docs/index.md", "# Home\n\nNo reference.\n");
    let site = clean_parity(&opts);
    assert!(!site.artifacts.contains_key("topic/index.html"));
    opts.site.base = "/new/".into();
    assert_eq!(clean_parity(&opts).report.rendered_pages, 1);
    opts.preview = true;
    assert_eq!(clean_parity(&opts).report.rendered_pages, 1);
    write(root, "docs/draft.md", "---\ndraft: true\n---\n# Draft\n");
    assert_eq!(clean_parity(&opts).report.pages, 1);
    opts.drafts = true;
    assert_eq!(clean_parity(&opts).report.pages, 2);
    opts.site.title = "Changed configuration".into();
    assert_eq!(clean_parity(&opts).report.rendered_pages, 2);
}
#[test]
fn changed_symbols_invalidate_referencing_guides_and_preserve_other_api_pages() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    let mut opts = options(root);
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/generator-api");
    opts.site.content = fixture.join("docs");
    opts.api = Some(grain_site::ApiPublication {
        model: serde_json::from_slice(&fs::read(fixture.join("model.json")).unwrap()).unwrap(),
        graph: Default::default(),
        link_options: Default::default(),
    });
    let first = clean_parity(&opts);
    assert_eq!(first.report.rendered_pages, first.report.pages);
    let api = opts.api.as_mut().unwrap();
    let symbol = api
        .model
        .packages
        .iter_mut()
        .flat_map(|p| &mut p.symbols)
        .find(|s| s.name == "Request" && s.kind == "interface")
        .unwrap();
    symbol.signature.text.push_str(" /* changed */");
    let changed = clean_parity(&opts);
    assert!(changed.report.rendered_pages > 1);
    assert!(changed.report.reused_pages > 50);
    assert!(
        changed
            .report
            .tasks
            .iter()
            .any(|t| t.id == "page:index.md" && t.reason.contains("reference:api:symbol:"))
    );
    opts.api
        .as_mut()
        .unwrap()
        .model
        .packages
        .iter_mut()
        .flat_map(|p| &mut p.symbols)
        .find(|s| s.name == "Request" && s.kind == "interface")
        .unwrap()
        .hidden = true;
    assert!(build(&opts).is_err());
}
#[test]
fn unchanged_publication_keeps_files_and_cached_builds_still_enforce_ownership() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    let opts = options(root);
    write(root, "docs/index.md", "# Home\n");
    let mut site = build(&opts).unwrap();
    site.publish().unwrap();
    let stamp = fs::metadata(root.join("out/index.html"))
        .unwrap()
        .modified()
        .unwrap();
    let mut site = build(&opts).unwrap();
    site.publish().unwrap();
    assert_eq!(site.report.written_files, 0);
    assert!(site.report.reused_files > 0);
    assert_eq!(
        stamp,
        fs::metadata(root.join("out/index.html"))
            .unwrap()
            .modified()
            .unwrap()
    );
    fs::write(root.join("out/index.html"), "user change").unwrap();
    assert!(site.publish().is_err());
}
