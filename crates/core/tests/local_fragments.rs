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
