use grain_model::{ApiModel, Dependency, DependencyGraph};
use grain_site::{ApiPublication, BuildOptions, Settings, build};
use std::{
    fs,
    path::{Path, PathBuf},
};

fn fixture() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/generator-api")
}
fn options(root: &Path) -> BuildOptions {
    let model = serde_json::from_slice(&fs::read(fixture().join("model.json")).unwrap()).unwrap();
    BuildOptions {
        site: Settings {
            title: "API docs".into(),
            content: fixture().join("docs"),
            output: root.join("out"),
            base: "/manual/".into(),
            ..Default::default()
        },
        drafts: false,
        preview: false,
        config_inputs: vec![],
        watch_inputs: vec![],
        watch_listings: vec![],
        cache: None,
        jobs: 2,
        api: Some(ApiPublication {
            model,
            graph: DependencyGraph::default(),
            link_options: Default::default(),
        }),
    }
}
fn write(root: &Path, path: &str, value: &str) {
    let path = root.join(path);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, value).unwrap();
}
fn html<'a>(site: &'a grain_site::BuiltSite, path: &str) -> &'a str {
    std::str::from_utf8(&site.artifacts[path]).unwrap()
}
fn route(site: &grain_site::BuiltSite, title: &str, kind: &str) -> String {
    let routes: serde_json::Value =
        serde_json::from_slice(&site.artifacts["_grain/api-routes.json"]).unwrap();
    routes
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["title"] == title && r["kind"] == kind)
        .unwrap()["route"]
        .as_str()
        .unwrap()
        .to_owned()
}
#[test]
fn mixed_publication_preserves_api_semantics_and_links_in_both_directions() {
    let root = tempfile::tempdir().unwrap();
    let options = options(root.path());
    let site = build(&options).unwrap();
    assert!(site.report.pages > 20);
    assert!(html(&site, "index.html").contains("/manual/api/"));
    assert!(!html(&site, "index.html").contains("{@link"));
    let send = route(&site, "send", "function");
    let send = html(
        &site,
        &format!("{}index.html", send.trim_start_matches('/')),
    );
    assert!(send.contains("api-type-parameters"));
    assert!(send.contains("api-parameters"));
    assert!(send.contains("é"));
    assert!(send.contains("style=\"color:"));
    assert!(
        send.split("aria-label=\"Code example\"")
            .nth(1)
            .unwrap()
            .split("</pre>")
            .next()
            .unwrap()
            .contains("<a href=")
    );
    let request = route(&site, "Request", "interface");
    let request = html(
        &site,
        &format!("{}index.html", request.trim_start_matches('/')),
    );
    assert!(request.contains("/manual/guides/start/#usage"));
    assert!(request.contains("RequestAlias"));
    let derived = route(&site, "TextContainer", "class");
    let derived = html(
        &site,
        &format!("{}index.html", derived.trim_start_matches('/')),
    );
    assert!(derived.contains("api-inherited-members"));
    assert!(derived.contains("string"));
    assert!(derived.contains("Container.get"));
    let state = route(&site, "State", "enum");
    let state = html(
        &site,
        &format!("{}index.html", state.trim_start_matches('/')),
    );
    assert!(state.contains("implementation"));
    assert!(state.contains("Driver"));
    let search: serde_json::Value =
        serde_json::from_slice(&site.artifacts["_grain/search.json"]).unwrap();
    assert!(
        search.as_array().unwrap().iter().any(
            |r| r["title"] == "Request" && r["text"].as_str().unwrap().contains("RequestAlias")
        )
    );
    for (path, bytes) in &site.artifacts {
        if path.ends_with(".html") || path.ends_with("search.json") {
            let text = std::str::from_utf8(bytes).unwrap();
            assert!(!text.contains("This secret implementation note"), "{path}");
        }
    }
    let routes: serde_json::Value =
        serde_json::from_slice(&site.artifacts["_grain/api-routes.json"]).unwrap();
    assert!(
        !routes
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["title"] == "hidden")
    );
    assert_eq!(
        routes
            .as_array()
            .unwrap()
            .iter()
            .filter(|r| r["title"] == "parse" && r["kind"] == "function")
            .count(),
        2
    );
    assert_eq!(site.artifacts, build(&options).unwrap().artifacts);
}

#[test]
fn guide_errors_keep_include_origins_and_recover_when_declaration_appears() {
    let root = tempfile::tempdir().unwrap();
    let mut options = options(root.path());
    options.site.content = root.path().join("docs");
    // Keep the API-to-guide link valid while the included symbol link fails.
    write(root.path(), "docs/guides/start.md", "# Guide\n## Usage\n");
    write(
        root.path(),
        "docs/index.md",
        "# Home\n<!-- grain:include _includes/note.md -->\n",
    );
    write(
        root.path(),
        "docs/_includes/note.md",
        "A note.\n{@link npm:@grain/site-typescript@1.0.0#Later}\n",
    );
    let error = build(&options).err().unwrap().to_string();
    assert!(error.contains("_includes/note.md:2:"), "{error}");
    let package = options
        .api
        .as_mut()
        .unwrap()
        .model
        .packages
        .iter_mut()
        .find(|p| p.language == "typescript")
        .unwrap();
    let mut symbol = package
        .symbols
        .iter()
        .find(|s| s.name == "Request")
        .unwrap()
        .clone();
    symbol.id = package.id.symbol_id(&["Later".into()], "interface", None);
    symbol.name = "Later".into();
    symbol.path = vec!["Later".into()];
    let mut export = package
        .exports
        .iter()
        .find(|e| e.path == vec!["Request".to_owned()])
        .unwrap()
        .clone();
    export.path = vec!["Later".into()];
    export.target.target = Some(symbol.id.clone());
    package.symbols.push(symbol);
    package.exports.push(export);
    assert!(build(&options).is_ok());
}

#[test]
fn dependency_scope_selects_version_and_missing_edges_never_fall_back() {
    let root = tempfile::tempdir().unwrap();
    let mut options = options(root.path());
    options.site.content = root.path().join("docs");
    write(root.path(), "docs/guides/start.md", "# Guide\n## Usage\n");
    write(
        root.path(),
        "docs/index.md",
        "---\npackage: npm:@grain/site-typescript@1.0.0\n---\n# Home\n{@link cargo:grain-site-rust#make}\n",
    );
    let publication = options.api.as_mut().unwrap();
    let rust = publication
        .model
        .packages
        .iter()
        .find(|p| p.language == "rust")
        .unwrap();
    let next = serde_json::to_string(rust)
        .unwrap()
        .replace("grain-site-rust@0.1.0", "grain-site-rust@0.2.0");
    let mut next: grain_model::Package = serde_json::from_str(&next).unwrap();
    next.id.version = "0.2.0".into();
    let origin = publication
        .model
        .packages
        .iter()
        .find(|p| p.language == "typescript")
        .unwrap()
        .id
        .clone();
    publication.graph.dependencies.push(Dependency {
        from: origin,
        alias: "grain-site-rust".into(),
        to: next.id.clone(),
        condition: None,
    });
    publication.model.packages.push(next);
    let site = build(&options).unwrap();
    let home = html(&site, "index.html");
    let routes: serde_json::Value =
        serde_json::from_slice(&site.artifacts["_grain/api-routes.json"]).unwrap();
    let target = routes
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["package"] == "cargo:grain-site-rust@0.2.0" && r["title"] == "make")
        .unwrap()["url"]
        .as_str()
        .unwrap();
    assert!(home.contains(target));
    options.api.as_mut().unwrap().graph.dependencies.clear();
    assert!(build(&options).is_err());
    write(
        root.path(),
        "docs/index.md",
        "# Home\n{@link cargo:grain-site-rust#make}\n",
    );
    assert!(
        build(&options)
            .err()
            .unwrap()
            .to_string()
            .contains("ambiguous")
    );
}

#[test]
fn collisions_missing_guides_and_release_filtered_targets_fail_before_publish() {
    let root = tempfile::tempdir().unwrap();
    let mut options = options(root.path());
    options.site.content = root.path().join("docs");
    write(root.path(), "docs/index.md", "# Home\n");
    let error = build(&options).err().unwrap().to_string();
    assert!(error.contains("guides/start.md"));
    assert!(!options.site.output.exists());
    write(root.path(), "docs/guides/start.md", "# Guide\n## Usage\n");
    write(root.path(), "docs/api.md", "# Conflicting page\n");
    assert!(
        build(&options)
            .err()
            .unwrap()
            .to_string()
            .contains("collision")
    );
    fs::remove_file(root.path().join("docs/api.md")).unwrap();
    write(
        root.path(),
        "docs/index.md",
        "# Home\n{@link npm:@grain/site-typescript@1.0.0#hidden}\n",
    );
    assert!(build(&options).is_err());
}

#[test]
fn imported_models_do_not_require_a_source_toolchain_and_can_publish_without_guides() {
    let root = tempfile::tempdir().unwrap();
    let mut options = options(root.path());
    options.site.content = root.path().join("docs");
    fs::create_dir(&options.site.content).unwrap();
    let publication = options.api.as_mut().unwrap();
    for package in &mut publication.model.packages {
        for symbol in &mut package.symbols {
            symbol.documentation = Default::default();
        }
        for export in &mut package.exports {
            export.documentation = None;
        }
    }
    let site = build(&options).unwrap();
    assert!(site.artifacts.contains_key("api/index.html"));
    assert!(site.artifacts.contains_key("index.html"));
    let model: ApiModel =
        serde_json::from_slice(&fs::read(fixture().join("model.json")).unwrap()).unwrap();
    assert_eq!(model.packages.len(), 2);
}

#[test]
fn guide_link_overrides_share_resolver_rules_and_validate_destinations() {
    let root = tempfile::tempdir().unwrap();
    let mut opts = options(root.path());
    opts.site.content = root.path().join("docs");
    write(
        root.path(),
        "docs/index.md",
        "---\npackage: npm:@grain/site-typescript@1.0.0\n---\n# Guide\n\n{@link External}\n",
    );
    write(root.path(), "docs/guides/start.md", "# Start\n\n## Usage\n");
    opts.api.as_mut().unwrap().link_options.symbol_links = vec![
        serde_json::from_value(
            serde_json::json!({"path":["External"],"url":"https://example.com/external"}),
        )
        .unwrap(),
    ];
    let site = build(&opts).unwrap();
    assert!(html(&site, "index.html").contains("href=\"https://example.com/external\""));
    opts.api.as_mut().unwrap().link_options.symbol_links[0].url = "/guides/start.md#usage".into();
    let site = build(&opts).unwrap();
    assert!(html(&site, "index.html").contains("href=\"/manual/guides/start/#usage\""));
    opts.api.as_mut().unwrap().link_options.symbol_links[0].url = "/missing.md".into();
    assert!(
        build(&opts)
            .err()
            .unwrap()
            .to_string()
            .contains("missing.md")
    );
}
