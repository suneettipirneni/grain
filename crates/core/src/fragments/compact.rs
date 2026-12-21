use std::collections::{BTreeMap, HashMap};

use grain_model::{Diagnostic, EntryPoint, Export, PackageId, Release, SymbolId, Visibility};
use serde::Serialize;

use super::{PackageIndex as LegacyIndex, SymbolIndex};

#[derive(Serialize)]
pub(super) struct PackageIndex<'a, 'model> {
    index_version: u32,
    id: &'model PackageId,
    language: &'model str,
    strings: Vec<&'model str>,
    symbols: Vec<Summary<'model>>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    entry_points: Vec<&'model EntryPoint>,
    exports: Vec<ExportRow<'model>>,
    chunks: &'a [String],
    diagnostics: &'model [Diagnostic],
    extensions: &'model BTreeMap<String, serde_json::Value>,
}

#[derive(Serialize)]
// ID, name and kind ordinals, path, parent, flags, overload, and chunk ordinal.
struct Summary<'a>(
    &'a str,
    usize,
    usize,
    Vec<usize>,
    Option<Parent<'a>>,
    u8,
    Option<u32>,
    usize,
);

#[derive(Serialize)]
#[serde(untagged)]
enum Parent<'a> {
    Ordinal(usize),
    Other(&'a SymbolId),
}

#[derive(Serialize)]
#[serde(untagged)]
enum ExportRow<'a> {
    Local(i64),
    Routed(i64, usize),
    Full(FullExport<'a>),
}

#[derive(Serialize)]
#[serde(transparent)]
struct FullExport<'a> {
    #[serde(skip)]
    row: usize,
    export: &'a Export,
}

impl<'a, 'model> PackageIndex<'a, 'model> {
    pub(super) fn encode(&self, prefix: &super::encoding::Prefix) -> serde_json::Result<Vec<u8>> {
        use serde_json::to_writer;
        let mut bytes = Vec::with_capacity(self.symbols.len() * 96 + self.exports.len() * 32);
        bytes.extend_from_slice(br#"{"index_version":"#);
        to_writer(&mut bytes, &self.index_version)?;
        bytes.extend_from_slice(br#","id":"#);
        to_writer(&mut bytes, &self.id)?;
        bytes.extend_from_slice(br#","language":"#);
        to_writer(&mut bytes, &self.language)?;
        bytes.extend_from_slice(br#","strings":"#);
        to_writer(&mut bytes, &self.strings)?;
        bytes.extend_from_slice(br#","symbols":"#);
        to_writer(&mut bytes, &self.symbols)?;
        debug_assert!(self.entry_points.is_empty());
        bytes.extend_from_slice(br#","exports":["#);
        for (i, row) in self.exports.iter().enumerate() {
            if i != 0 {
                bytes.push(b',');
            }
            match row {
                ExportRow::Routed(..) => unreachable!("registry indexes use serde"),
                ExportRow::Local(n) => to_writer(&mut bytes, n)?,
                ExportRow::Full(full) => bytes.extend_from_slice(prefix.export(full.row)),
            }
        }
        bytes.extend_from_slice(br#"],"chunks":"#);
        to_writer(&mut bytes, &self.chunks)?;
        bytes.extend_from_slice(br#","diagnostics":"#);
        bytes.extend_from_slice(if self.diagnostics.is_empty() {
            b"[]"
        } else {
            prefix.diagnostics()
        });
        bytes.extend_from_slice(br#","extensions":"#);
        to_writer(&mut bytes, &self.extensions)?;
        bytes.push(b'}');
        debug_assert_eq!(bytes, serde_json::to_vec(self)?);
        Ok(bytes)
    }

    pub(super) fn new(index: &'a LegacyIndex<'model>) -> Self {
        Self::select(index, index.exports.iter().enumerate())
    }

    pub(super) fn registry(index: &'a LegacyIndex<'model>) -> Self {
        Self::build(index, index.exports.iter().enumerate(), true)
    }
    pub(super) fn select(
        index: &'a LegacyIndex<'model>,
        exports: impl Iterator<Item = (usize, &'model Export)>,
    ) -> Self {
        Self::build(index, exports, false)
    }
    fn build(
        index: &'a LegacyIndex<'model>,
        exports: impl Iterator<Item = (usize, &'model Export)>,
        routed: bool,
    ) -> Self {
        let prefix = format!("{}#", index.id.coordinate());
        let numbers = &index.numbers;
        let mut strings = Vec::new();
        let mut string_ids = HashMap::new();
        let mut intern = |value: &'model str| {
            *string_ids.entry(value).or_insert_with(|| {
                strings.push(value);
                strings.len() - 1
            })
        };
        let symbols = index
            .symbols
            .iter()
            .map(|symbol| {
                let short = symbol.id.0.strip_prefix(&prefix);
                Summary(
                    short.unwrap_or(&symbol.id.0),
                    intern(symbol.name),
                    intern(symbol.kind),
                    symbol.path.iter().map(|part| intern(part)).collect(),
                    symbol.parent.map(|parent| {
                        numbers
                            .get(parent)
                            .copied()
                            .map_or(Parent::Other(parent), Parent::Ordinal)
                    }),
                    flags(symbol, short.is_some()),
                    symbol.overload,
                    symbol.chunk,
                )
            })
            .collect();
        let mut entry_points = Vec::new();
        let mut entries = BTreeMap::new();
        let exports = exports
            .map(|(row, export)| {
                if !routed && export.entry_point.is_some() {
                    return ExportRow::Full(FullExport { row, export });
                }
                let local = export
                    .target
                    .target
                    .as_ref()
                    .and_then(|target| numbers.get(target).copied())
                    .filter(|number| simple_export(export, &index.symbols[*number]));
                local.map_or(ExportRow::Full(FullExport { row, export }), |number| {
                    let number = number as i64;
                    let signed = if export.type_only {
                        -number - 1
                    } else {
                        number
                    };
                    if let Some(entry) = &export.entry_point {
                        let ordinal = *entries.entry(entry).or_insert_with(|| {
                            entry_points.push(entry);
                            entry_points.len() - 1
                        });
                        ExportRow::Routed(signed, ordinal)
                    } else {
                        ExportRow::Local(signed)
                    }
                })
            })
            .collect();
        Self {
            index_version: if entry_points.is_empty() { 1 } else { 2 },
            entry_points,
            id: index.id,
            language: index.language,
            strings,
            symbols,
            exports,
            chunks: &index.chunks,
            diagnostics: index.diagnostics,
            extensions: index.extensions,
        }
    }
}

fn flags(symbol: &SymbolIndex<'_>, short: bool) -> u8 {
    let visibility = match symbol.visibility {
        Visibility::Private => 0,
        Visibility::Package => 1,
        Visibility::Protected => 2,
        Visibility::Public => 3,
    };
    let release = match symbol.release {
        Release::Internal => 0,
        Release::Alpha => 1,
        Release::Beta => 2,
        Release::Public => 3,
    };
    visibility | (release << 2) | (u8::from(symbol.hidden) << 4) | (u8::from(short) << 5)
}

fn simple_export(export: &Export, symbol: &SymbolIndex<'_>) -> bool {
    let target = &export.target;
    !export.glob
        && !export.generated
        && export.release.is_none()
        && export.documentation.is_none()
        && target.package.is_none()
        && target.entry_point.is_none()
        && target.url.is_none()
        && target.link_url.is_none()
        && target.absolute
        && target.path == symbol.path
        && export.path == symbol.path
        && target.kind.as_deref() == Some(symbol.kind)
        && target.overload == symbol.overload
}
