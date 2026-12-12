use std::{fs, path::Path};

use grain_core::{write_fragments, write_local_fragments};
use grain_model::ApiModel;
use serde_json::Value;

fn json(path: &Path) -> Value {
    serde_json::from_slice(&fs::read(path).unwrap()).unwrap()
}

#[test]
fn server_and_http_fragments_share_complete_indexes_and_chunks() {
    let model: ApiModel =
        serde_json::from_str(include_str!("../../../fixtures/generator-api/model.json")).unwrap();
    let full = tempfile::tempdir().unwrap();
    let local = tempfile::tempdir().unwrap();
    write_fragments(&model, full.path()).unwrap();
    write_local_fragments(&model, local.path()).unwrap();
    let mut manifest = json(&full.path().join("manifest.json"));
    for package in manifest["packages"].as_array_mut().unwrap() {
        let fields = package.as_object_mut().unwrap();
        for optional in ["prefetch", "routes", "overview"] {
            fields.remove(optional);
        }
        let meta_path = fields["meta"].as_str().unwrap();
        let meta = json(&full.path().join(meta_path));
        let paths = meta["chunks"]
            .as_array()
            .unwrap()
            .iter()
            .map(|chunk| chunk.as_str().unwrap())
            .chain([meta_path])
            .chain(fields.get("index").and_then(Value::as_str));
        for path in paths {
            assert_eq!(
                fs::read(full.path().join(path)).unwrap(),
                fs::read(local.path().join(path)).unwrap(),
                "{path}"
            );
        }
    }
    assert_eq!(manifest, json(&local.path().join("manifest.json")));
}

#[test]
fn registry_interns_only_lossless_routes_and_reuses_declaration_chunks() {
    use grain_core::write_registry_cache;
    use grain_model::EntryPoint;
    use serde_json::json;

    let mut model: ApiModel =
        serde_json::from_str(include_str!("../../../fixtures/generator-api/model.json")).unwrap();
    model.packages.truncate(1);
    let package = &mut model.packages[0];
    let root = package.exports[0].clone();
    let mut named = package.exports[1].clone();
    named.entry_point = Some(EntryPoint {
        path: "./v10".into(),
        conditions: vec!["import".into()],
    });
    let mut types = named.clone();
    types.type_only = true;
    let mut alias = named.clone();
    alias.path = vec!["Alias".into()];
    package.exports = vec![root, named.clone(), types, alias.clone()];

    let registry = tempfile::tempdir().unwrap();
    let local = tempfile::tempdir().unwrap();
    write_registry_cache(&model, registry.path()).unwrap();
    write_local_fragments(&model, local.path()).unwrap();

    let entry = &json(&registry.path().join("manifest.json"))["packages"][0];
    assert!(entry.get("index").is_none());
    let index = json(&registry.path().join(entry["meta"].as_str().unwrap()));
    assert_eq!(index["index_version"], 2);
    assert_eq!(index["entry_points"], json!([named.entry_point]));
    let ordinal = index["exports"][1][0].as_i64().unwrap();
    assert_eq!(
        index["symbols"][ordinal as usize][1],
        index["strings"]
            .as_array()
            .unwrap()
            .iter()
            .position(|s| s == "Container")
            .unwrap()
    );
    assert_eq!(
        index["exports"],
        json!([0, [ordinal, 0], [-ordinal - 1, 0], alias])
    );

    let public = &json(&local.path().join("manifest.json"))["packages"][0];
    let compact = json(&local.path().join(public["index"].as_str().unwrap()));
    assert_eq!(compact["index_version"], 1);
    assert!(compact.get("entry_points").is_none());
    assert_eq!(compact["exports"][1], json!(named));
    assert_eq!(index["chunks"], compact["chunks"]);
    for path in index["chunks"].as_array().unwrap() {
        let file = path.as_str().unwrap();
        assert_eq!(
            fs::read(registry.path().join(file)).unwrap(),
            fs::read(local.path().join(file)).unwrap()
        );
    }
}
