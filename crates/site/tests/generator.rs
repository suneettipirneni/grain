use grain_site::{BuildOptions, Settings, build};
use std::{
    fs,
    path::{Path, PathBuf},
};

fn options(root: &Path) -> BuildOptions {
    BuildOptions {
        site: Settings {
            title: "Test docs".into(),
            content: root.join("docs"),
            output: root.join("out"),
            base: "/manual/".into(),
            url: Some("https://example.com".into()),
            api: Default::default(),
        },
        drafts: false,
        preview: false,
        config_inputs: Vec::new(),
        watch_inputs: Vec::new(),
        watch_listings: vec![],
        cache: None,
        jobs: 2,
        api: None,
    }
}
fn write(root: &Path, path: &str, content: &str) {
    let file = root.join(path);
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(file, content).unwrap();
}
fn html<'a>(site: &'a grain_site::BuiltSite, path: &str) -> &'a str {
    std::str::from_utf8(&site.artifacts[path]).unwrap()
}

#[test]
fn builds_fixture_with_base_paths_unicode_search_and_highlighting() {
    let root = tempfile::tempdir().unwrap();
    let mut config = options(root.path());
    config.site.content =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/generator/docs");
    let mut site = build(&config).unwrap();
    assert_eq!(site.report.pages, 4);
    let home = html(&site, "index.html");
    assert!(home.contains("/manual/guides/writing/"));
    assert!(home.contains("/manual/guides/publishing/#deployment-paths"));
    assert!(!home.contains("draft/"));
    assert!(!home.contains("data-preview"));
    assert!(home.contains("Skip to content"));
    let writing = html(&site, "guides/writing/index.html");
    assert!(writing.contains("id=\"café-and-unicode\""));
    assert!(writing.contains("/manual/assets/document.svg"));
    assert!(writing.contains("style=\"color:"));
    let plain = ammonia::Builder::default()
        .tags(std::collections::HashSet::new())
        .clean(writing)
        .to_string();
    assert!(plain.contains("&lt;!-- grain:include"));
    let search: serde_json::Value =
        serde_json::from_slice(&site.artifacts["_grain/search.json"]).unwrap();
    assert_eq!(search.as_array().unwrap().len(), 4);
    assert!(html(&site, "sitemap.xml").contains("https://example.com/manual/"));
    let again = build(&config).unwrap();
    assert_eq!(site.artifacts, again.artifacts);
    site.publish().unwrap();
    assert!(root.path().join("out/index.html").exists());
}

#[test]
fn broken_included_links_keep_original_locations_and_do_not_publish() {
    let root = tempfile::tempdir().unwrap();
    write(
        root.path(),
        "docs/index.md",
        "# Home\n<!-- grain:include _includes/note.md -->\n",
    );
    write(
        root.path(),
        "docs/_includes/note.md",
        "Included note.\n[Missing](../absent.md)\n",
    );
    let error = build(&options(root.path())).err().unwrap().to_string();
    assert!(error.contains("_includes/note.md:2:"), "{error}");
    assert!(!root.path().join("out").exists());
    write(root.path(), "docs/absent.md", "# Present now\n");
    assert!(build(&options(root.path())).is_ok());
}

#[test]
fn broken_anchor_and_draft_links_are_errors_until_available() {
    let root = tempfile::tempdir().unwrap();
    write(
        root.path(),
        "docs/index.md",
        "# Home\n[Link](draft.md#target)\n",
    );
    write(
        root.path(),
        "docs/draft.md",
        "---\ndraft: true\n---\n# Draft\n## Target\n",
    );
    let mut config = options(root.path());
    assert!(build(&config).is_err());
    config.drafts = true;
    assert!(build(&config).is_ok());
    write(root.path(), "docs/draft.md", "# Draft\n## Other\n");
    assert!(
        build(&config)
            .err()
            .unwrap()
            .to_string()
            .contains("heading #target")
    );
}

#[test]
fn changes_and_deletions_match_clean_builds_and_preserve_unowned_files() {
    let root = tempfile::tempdir().unwrap();
    write(root.path(), "docs/index.md", "# Home\n[Old](old.md)\n");
    write(root.path(), "docs/old.md", "# Old\n");
    let config = options(root.path());
    build(&config).unwrap().publish().unwrap();
    write(root.path(), "out/CNAME", "docs.example.com");
    fs::remove_file(root.path().join("docs/old.md")).unwrap();
    write(root.path(), "docs/index.md", "# Home\nUpdated.\n");
    let mut next = build(&config).unwrap();
    next.publish().unwrap();
    assert!(!root.path().join("out/old/index.html").exists());
    assert_eq!(
        fs::read_to_string(root.path().join("out/CNAME")).unwrap(),
        "docs.example.com"
    );
    let fresh = build(&config).unwrap();
    assert_eq!(next.artifacts, fresh.artifacts);
    let previous = fs::read(root.path().join("out/index.html")).unwrap();
    write(
        root.path(),
        "docs/index.md",
        "# Home\n[Broken](missing.md)\n",
    );
    assert!(build(&config).is_err());
    assert_eq!(
        fs::read(root.path().join("out/index.html")).unwrap(),
        previous
    );
}

#[test]
fn metadata_and_output_paths_fail_with_actionable_errors() {
    let root = tempfile::tempdir().unwrap();
    write(
        root.path(),
        "docs/index.md",
        "---\nunknown_setting: true\n---\n# Home\n",
    );
    assert!(build(&options(root.path())).is_err());
    write(root.path(), "docs/index.md", "# Home\n");
    let mut config = options(root.path());
    config.site.output = root.path().join("docs/generated");
    assert!(
        build(&config)
            .err()
            .unwrap()
            .to_string()
            .contains("overlap")
    );
    write(root.path(), "docs/404.md", "# Override\n");
    assert!(build(&options(root.path())).is_err());
}

#[test]
fn html_and_unsafe_link_inputs_cannot_execute_script() {
    let root = tempfile::tempdir().unwrap();
    write(
        root.path(),
        "docs/index.md",
        "# Home\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n",
    );
    let site = build(&options(root.path())).unwrap();
    let home = html(&site, "index.html");
    assert!(!home.contains("alert(1)"));
    assert!(!home.contains("onerror"));
    write(
        root.path(),
        "docs/index.md",
        "# Home\n[Execute](javascript:alert%281%29)\n",
    );
    assert!(build(&options(root.path())).is_err());
}

#[test]
fn custom_slug_changes_links_but_not_source_relative_resolution() {
    let root = tempfile::tempdir().unwrap();
    write(
        root.path(),
        "docs/index.md",
        "# Home\n[Guide](nested/guide.md)\n",
    );
    write(
        root.path(),
        "docs/nested/guide.md",
        "---\nslug: start-here\n---\n# Guide\n[Home](../index.md)\n",
    );
    let site = build(&options(root.path())).unwrap();
    assert!(html(&site, "index.html").contains("/manual/start-here/"));
    assert!(html(&site, "start-here/index.html").contains("href=\"/manual/\""));
}

#[test]
fn generates_a_landing_page_when_index_is_absent() {
    let root = tempfile::tempdir().unwrap();
    write(root.path(), "docs/guide.md", "# Guide\n");
    let site = build(&options(root.path())).unwrap();
    assert!(html(&site, "index.html").contains("Explore the documentation"));
    assert!(site.artifacts.contains_key("404.html"));
}

#[test]
fn root_links_resolve_a_custom_home_route() {
    let root = tempfile::tempdir().unwrap();
    write(root.path(), "docs/home.md", "---\nslug: /\n---\n# Home\n");
    write(root.path(), "docs/guide.md", "# Guide\n[Home](/#home)\n");
    let site = build(&options(root.path())).unwrap();
    assert!(html(&site, "guide/index.html").contains("href=\"/manual/#home\""));
}

#[test]
fn rejects_invalid_origins_and_reserved_heading_ids() {
    let root = tempfile::tempdir().unwrap();
    write(root.path(), "docs/index.md", "# Content\n## Search input\n");
    let mut config = options(root.path());
    let site = build(&config).unwrap();
    assert!(html(&site, "index.html").contains("id=\"_grain-content\""));
    assert!(html(&site, "index.html").contains("id=\"content\""));
    for origin in [
        "https://",
        "https://example.com/docs/",
        "https://user@example.com",
        "https://example.com?q=1",
    ] {
        config.site.url = Some(origin.into());
        assert!(build(&config).is_err(), "{origin}");
    }
    config.site.url = None;
    // Explicit heading IDs use the standard {#id} spelling.
    write(
        root.path(),
        "docs/index.md",
        "# Home\n## Reserved {#_grain-content}\n",
    );
    assert!(build(&config).is_err());
}
