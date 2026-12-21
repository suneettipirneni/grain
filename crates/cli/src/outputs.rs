use std::{fs, path::Path};

use anyhow::{Context, Result, ensure};
use grain_model::{ApiModel, FORMAT_VERSION, Release};
use serde_json::json;

use crate::files::{read, write, write_json};

pub fn read_model(path: &Path) -> Result<ApiModel> {
    let model: ApiModel = read(path)?;
    ensure!(
        model.format_version == FORMAT_VERSION,
        "unsupported Graindoc format {} in {}",
        model.format_version,
        path.display()
    );
    Ok(model)
}

pub fn metadata(output: Option<&Path>, tsdoc: bool) -> Result<()> {
    if tsdoc {
        return write_json(
            output,
            &json!({
                "tsdocVersion": "0.12",
                "toolPackages": [{ "packageName": "grain", "packageVersion": env!("CARGO_PKG_VERSION") }],
            }),
        );
    }
    write_json(
        output,
        &json!({
            "format_version": FORMAT_VERSION,
            "extractor": { "name": "grain", "version": env!("CARGO_PKG_VERSION") },
            "languages": ["rust", "typescript", "python"],
            "extension_protocol_version": grain_extension::PROTOCOL_VERSION,
            "documentation": {
                "body": "commonmark",
                "symbol_links": "{@link ecosystem:package#symbol | label}",
                "inheritance": "{@inheritDoc declarationReference}",
                "release_tags": ["@internal", "@alpha", "@beta", "@public"]
            }
        }),
    )
}

pub fn documents(input: &Path, output: &Path, minimum: Release, yaml: bool) -> Result<()> {
    let mut model = grain_core::model(Vec::new());
    let mut models = if input.is_dir() {
        fs::read_dir(input)?
            .map(|entry| entry.map(|entry| entry.path()))
            .collect::<std::io::Result<Vec<_>>>()?
            .into_iter()
            .filter(|path| {
                path.extension()
                    .is_some_and(|extension| extension == "json")
            })
            .collect()
    } else {
        vec![input.to_owned()]
    };
    models.sort();
    for path in models {
        model.packages.append(&mut read_model(&path)?.packages);
    }
    ensure!(
        !model.packages.is_empty(),
        "no Graindoc packages found in {}",
        input.display()
    );
    grain_core::link(&mut model, &Default::default(), &Default::default())?;
    render_documents(&model, output, minimum, yaml)
}

pub fn render_documents(
    model: &ApiModel,
    output: &Path,
    minimum: Release,
    yaml: bool,
) -> Result<()> {
    let pages = if yaml {
        grain_core::render_universal_reference(model, minimum)
    } else {
        grain_core::render_markdown(model, minimum)
    };
    for (file, content) in pages {
        let path = output.join(file);
        write(Some(&path), content.as_bytes())
            .with_context(|| format!("render {}", path.display()))?;
    }
    Ok(())
}

pub fn read_messages(path: Option<&Path>) -> Result<grain_core::MessageSettings> {
    path.map(read).transpose().map(Option::unwrap_or_default)
}
