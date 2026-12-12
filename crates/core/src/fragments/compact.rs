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
    // Signed symbol ordinal (as in Local), then entry-point ordinal.
    Routed(i64, usize),
    Full(&'a Export),
}

impl<'a, 'model> PackageIndex<'a, 'model> {
    pub(super) fn new(index: &'a LegacyIndex<'model>) -> Self {
        Self::encode(index, false)
    }

    pub(super) fn registry(index: &'a LegacyIndex<'model>) -> Self {
        Self::encode(index, true)
    }

    fn encode(index: &'a LegacyIndex<'model>, routed: bool) -> Self {
        let prefix = format!("{}#", index.id.coordinate());
        let numbers: HashMap<_, _> = index
            .symbols
            .iter()
            .enumerate()
            .map(|(number, symbol)| (symbol.id, number))
            .collect();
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
        let exports = index
            .exports
            .iter()
            .map(|export| {
                if !routed && export.entry_point.is_some() {
                    return ExportRow::Full(export);
                }
                let local = export
                    .target
                    .target
                    .as_ref()
                    .and_then(|target| numbers.get(target).copied())
                    .filter(|number| simple_export(export, &index.symbols[*number]));
                local.map_or(ExportRow::Full(export), |number| {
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
