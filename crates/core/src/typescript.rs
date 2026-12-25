//! On-demand views of already linked TypeScript declarations. No extraction
//! work or expanded text is added to the canonical model.
use std::{
    collections::{HashMap, HashSet, VecDeque},
    path::Path,
    process::{Command, Stdio},
};

use anyhow::{Context, Result, ensure};
use grain_model::{ApiModel, Symbol, SymbolId, TypeExpression, Visibility};
use serde::Serialize;

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TypeView {
    Simplify,
    Expand,
    /// Expand up to this many levels (1 through 6).
    ExpandTo(u8),
}

// npm source archives omit symlinks. WASI builds use the workspace source
// directly, while the native crate keeps its self-contained packaged path.
#[cfg(target_os = "wasi")]
macro_rules! signature_source {
    () => {
        include_str!("../../../packages/model/src/typescript.mjs")
    };
}
#[cfg(not(target_os = "wasi"))]
macro_rules! signature_source {
    () => {
        include_str!("typescript.mjs")
    };
}

const RUNNER: &str = concat!(
    signature_source!(),
    r#"
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const ts = createRequire(process.cwd() + '/grain.cjs')(process.argv[1]);
const [id, mode, rows] = JSON.parse(readFileSync(0, 'utf8'));
const index = new Map(rows.map(s => [s.id, s]));
const output = await typescriptSignature(ts, index.get(id), typeof mode === "string" ? mode : "expand",
  ref => index.get(ref.target),
  owner => rows.filter(s => s.parent === owner.id && memberKinds.has(s.kind)), mode.expandto);
process.stdout.write(JSON.stringify(output));
"#
);

/// Render a signature without changing its stored text or reference offsets.
/// Pass a trusted TypeScript compiler API installation (e.g. TypeScript 5.9).
/// Only linked TypeScript targets in the model are followed. The Node bridge
/// shares the transform used by @graindoc/model/typescript.
pub fn typescript_signature(
    model: &ApiModel,
    id: &SymbolId,
    mode: TypeView,
    compiler: &Path,
) -> Result<TypeExpression> {
    if let TypeView::ExpandTo(depth) = mode {
        ensure!(
            (1..=6).contains(&depth),
            "expected type depth from 1 through 6"
        );
    }
    let rows = typescript_view_symbols(model, id)?;
    let mut child = Command::new("node")
        .args(["--input-type=module", "-e", RUNNER])
        .arg(
            compiler
                .canonicalize()
                .context("find TypeScript compiler API")?,
        )
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .context("start TypeScript view")?;
    let written = serde_json::to_writer(child.stdin.take().unwrap(), &(id, mode, rows));
    let output = child.wait_with_output()?;
    ensure!(
        output.status.success(),
        "TypeScript view failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    written?;
    Ok(serde_json::from_slice(&output.stdout)?)
}

/// Collect just the reachable linked TypeScript declarations for an on-demand view.
/// Both the native compiler bridge and WASI use the same traversal limits.
pub fn typescript_view_symbols<'a>(
    model: &'a ApiModel,
    id: &SymbolId,
) -> Result<Vec<DisplaySymbol<'a>>> {
    let mut index = HashMap::new();
    let mut children: HashMap<_, Vec<_>> = HashMap::new();
    for item in model
        .packages
        .iter()
        .filter(|p| p.language == "typescript")
        .flat_map(|p| &p.symbols)
    {
        index.insert(&item.id, item);
        if let Some(parent) = &item.parent
            && item.visibility == Visibility::Public
            && !item.hidden
        {
            children.entry(parent).or_default().push(&item.id);
        }
    }
    ensure!(index.contains_key(id), "expected a TypeScript symbol");
    let mut queue = VecDeque::from([(id, 0)]);
    let mut seen = HashSet::new();
    let mut rows = Vec::new();
    while let Some((key, depth)) = queue.pop_front() {
        if depth > 8 || !seen.insert(key) {
            continue;
        }
        let Some(&item) = index.get(key) else {
            continue;
        };
        ensure!(rows.len() < 2048, "TypeScript view exceeds symbol limit");
        rows.push(DisplaySymbol::from(item));
        if item.kind == "interface"
            && let Some(fields) = children.get(key)
        {
            queue.extend(fields.iter().map(|&key| (key, depth + 1)));
        }
        queue.extend(
            item.signature
                .all_references()
                .filter_map(|r| r.target.as_ref())
                .map(|key| (key, depth + 1)),
        );
    }
    Ok(rows)
}

#[derive(Serialize)]
pub struct DisplaySymbol<'a> {
    id: &'a SymbolId,
    parent: Option<&'a SymbolId>,
    name: &'a str,
    kind: &'a str,
    signature: &'a grain_model::Signature,
}

impl<'a> From<&'a Symbol> for DisplaySymbol<'a> {
    fn from(value: &'a Symbol) -> Self {
        Self {
            id: &value.id,
            parent: value.parent.as_ref(),
            name: &value.name,
            kind: &value.kind,
            signature: &value.signature,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn compiler_views_keep_the_original_model() {
        let compiler = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../apps/registry-docs/node_modules/typescript");
        let pkg = serde_json::from_value(json!({
            "id":{"ecosystem":"npm","name":"demo","version":"1.0.0"},
            "language":"typescript","exports":[],
            "symbols":[{"name":"Card","kind":"type-alias","id":"npm:demo@1.0.0#Card:type-alias",
                "path":["Card"],"visibility":"public","release":"public",
                "signature":{"text":"type Card = Record<'key', number | never>;"},
                "documentation":{"summary":"","markdown":""}}]
        }))
        .unwrap();
        let model = crate::model(vec![pkg]);
        let sym = &model.packages[0].symbols[0];
        let expanded = typescript_signature(&model, &sym.id, TypeView::Expand, &compiler).unwrap();
        assert_eq!(expanded.text, "type Card = { 'key': number | never };");
        let first =
            typescript_signature(&model, &sym.id, TypeView::ExpandTo(1), &compiler).unwrap();
        assert_eq!(first.text, expanded.text);
        assert!(typescript_signature(&model, &sym.id, TypeView::ExpandTo(0), &compiler).is_err());
        let simplified =
            typescript_signature(&model, &sym.id, TypeView::Simplify, &compiler).unwrap();
        assert_eq!(simplified.text, "type Card = Record<'key', number>;");
        assert_eq!(
            sym.signature.text,
            "type Card = Record<'key', number | never>;"
        );
    }
}
