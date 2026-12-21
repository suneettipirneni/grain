//! A narrower exchange for commands that only update symbol documentation.
use std::{
    collections::{BTreeMap, HashMap},
    path::Path,
};

use anyhow::{Result, ensure};
use grain_model::{ApiModel, Documentation, PackageId, Relation, SymbolId};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{PROTOCOL_VERSION, Request, exchange, request};

#[derive(Serialize)]
struct Input<'a> {
    #[serde(flatten)]
    request: &'a Request,
    documentation_only: Projection<'a>,
}

#[derive(Serialize)]
struct Projection<'a> {
    packages: Vec<Package<'a>>,
}

#[derive(Serialize)]
struct Package<'a> {
    id: &'a PackageId,
    symbols: Vec<Declaration<'a>>,
}

#[derive(Serialize)]
struct Declaration<'a> {
    id: &'a SymbolId,
    name: &'a str,
    kind: &'a str,
    path: &'a [String],
    documentation: &'a Documentation,
    relations: &'a [Relation],
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Output {
    protocol_version: u32,
    edits: Vec<Edit>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Edit {
    id: SymbolId,
    documentation: Documentation,
    #[serde(default)]
    extensions: BTreeMap<String, Value>,
}

/// Run a documentation-only parser. Keep the original signatures and graph in memory.
pub fn parse_doc_edits(
    program: &Path,
    args: &[String],
    root: &Path,
    options: Value,
    mut model: ApiModel,
) -> Result<ApiModel> {
    let request = request(root, options)?;
    let packages = model
        .packages
        .iter()
        .map(|pkg| Package {
            id: &pkg.id,
            symbols: pkg
                .symbols
                .iter()
                .map(|s| Declaration {
                    id: &s.id,
                    name: &s.name,
                    kind: &s.kind,
                    path: &s.path,
                    documentation: &s.documentation,
                    relations: &s.relations,
                })
                .collect(),
        })
        .collect();
    let output: Output = exchange(
        program,
        args,
        &request.root,
        &Input {
            request: &request,
            documentation_only: Projection { packages },
        },
    )?;
    ensure!(
        output.protocol_version == PROTOCOL_VERSION,
        "unsupported documentation edit protocol {}",
        output.protocol_version
    );
    let mut edits = HashMap::with_capacity(output.edits.len());
    for edit in output.edits {
        ensure!(
            edits
                .insert(edit.id, (edit.documentation, edit.extensions))
                .is_none(),
            "duplicate documentation edit"
        );
    }
    for symbol in model.packages.iter_mut().flat_map(|pkg| &mut pkg.symbols) {
        if let Some((docs, extensions)) = edits.remove(&symbol.id) {
            symbol.documentation = docs;
            symbol.extensions.extend(extensions);
        }
    }
    if let Some(id) = edits.keys().next() {
        return Err(anyhow::anyhow!(
            "unknown documentation edit target {}",
            id.0
        ));
    }
    Ok(model)
}
