//! Compact registry indexes stay in Rust. Materialize summaries only for a
//! requested route, in one batch regardless of the number of matching rows.
use std::{
    collections::{BTreeMap, HashMap},
    sync::OnceLock,
};

use grain_model::{Diagnostic, EntryPoint, PackageId, Release};
use serde::{
    Deserialize, Deserializer, Serialize,
    de::{self, MapAccess, SeqAccess, Visitor},
};
use serde_json::{Value, json};

#[derive(Deserialize)]
struct Compact {
    index_version: u32,
    id: PackageId,
    language: String,
    strings: Vec<String>,
    symbols: Vec<Symbol>,
    entry_points: Option<Vec<EntryPoint>>,
    exports: Vec<Row>,
    chunks: Vec<String>,
    diagnostics: Vec<Diagnostic>,
    extensions: Value,
}

// Mirrors grain-core's compact summary tuple.
#[derive(Deserialize)]
struct Symbol {
    id: String,
    name: usize,
    kind: usize,
    path: Vec<usize>,
    parent: Option<Parent>,
    flags: u8,
    overload: Option<u32>,
    chunk: usize,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Parent {
    Number(usize),
    External(String),
}

enum Row {
    Routed(i32, usize),
    Local(i32),
    Full(Value),
}

// Avoid buffering a serde Content tree and retrying variants for every
// export. Compact rows are unambiguous from the first JSON token.
impl<'de> Deserialize<'de> for Row {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Export;
        impl<'de> Visitor<'de> for Export {
            type Value = Row;
            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("a signed symbol ordinal, a route pair or an export object")
            }
            fn visit_i64<E: de::Error>(self, n: i64) -> Result<Row, E> {
                i32::try_from(n).map(Row::Local).map_err(E::custom)
            }
            fn visit_u64<E: de::Error>(self, n: u64) -> Result<Row, E> {
                i32::try_from(n).map(Row::Local).map_err(E::custom)
            }
            fn visit_seq<A: SeqAccess<'de>>(self, seq: A) -> Result<Row, A::Error> {
                let (symbol, point) =
                    Deserialize::deserialize(de::value::SeqAccessDeserializer::new(seq))?;
                Ok(Row::Routed(symbol, point))
            }
            fn visit_map<A: MapAccess<'de>>(self, map: A) -> Result<Row, A::Error> {
                Value::deserialize(de::value::MapAccessDeserializer::new(map)).map(Row::Full)
            }
        }
        deserializer.deserialize_any(Export)
    }
}

struct Group {
    entry: EntryPoint,
    rows: Vec<usize>,
    highest: Option<Release>,
    // Only index entry points a caller navigates. A first-segment bucket
    // covers exact lookups and children and preserves original row order.
    by_root: OnceLock<HashMap<String, Vec<usize>>>,
}

struct Route {
    symbol: Option<usize>,
    group: usize,
    release: Option<Release>,
    source: Source,
}

// Full exports are uncommon (aliases, external references, custom docs).
// Keep their original objects on the JS side, validated by @graindocs/model.
enum Source {
    Local(i32),
    Full(usize),
}

pub struct Index {
    pub header: String,
    pub diagnostics: Vec<Diagnostic>,
    symbols: Vec<Symbol>,
    strings: Vec<String>,
    ids: HashMap<String, usize>,
    groups: Vec<Group>,
    routes: Vec<Route>,
    aliases: Vec<Vec<usize>>,
    members: OnceLock<HashMap<String, Vec<usize>>>,
    full_paths: Vec<Vec<String>>,
}

#[derive(Serialize)]
pub struct Summary<'a> {
    id: &'a str,
    name: &'a str,
    kind: &'a str,
    path: Vec<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    parent: Option<&'a str>,
    visibility: &'static str,
    release: Release,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    hidden: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    overload: Option<u32>,
    chunk: usize,
}

const RELEASES: [Release; 4] = [
    Release::Internal,
    Release::Alpha,
    Release::Beta,
    Release::Public,
];
const VISIBILITY: [&str; 4] = ["private", "package", "protected", "public"];

impl Symbol {
    fn parent<'a>(&'a self, symbols: &'a [Symbol]) -> Option<&'a str> {
        match self.parent.as_ref()? {
            Parent::Number(n) => Some(&symbols[*n].id),
            Parent::External(id) => Some(id),
        }
    }
    fn release(&self) -> Release {
        RELEASES[((self.flags >> 2) & 3) as usize]
    }
}

// Memoize the minimum release along each ancestry chain. A hidden ancestor
// or a cycle hides the entire chain. Avoid recursion on untrusted depths.
fn effective(symbols: &[Symbol], ids: &HashMap<String, usize>) -> Vec<Option<Release>> {
    let mut visited = vec![false; symbols.len()];
    let mut releases = vec![None; symbols.len()];
    let mut trail = Vec::new();
    for start in 0..symbols.len() {
        let mut at = start;
        let mut level = loop {
            if visited[at] {
                break releases[at];
            }
            visited[at] = true;
            if symbols[at].flags & 16 != 0 {
                break None;
            }
            trail.push(at);
            at = match &symbols[at].parent {
                Some(Parent::Number(n)) => *n,
                Some(Parent::External(s)) if ids.contains_key(s) => ids[s],
                _ => break Some(Release::Public),
            };
        };
        while let Some(n) = trail.pop() {
            level = level.map(|r| r.min(symbols[n].release()));
            releases[n] = level;
        }
    }
    releases
}

impl Index {
    pub fn parse(bytes: &[u8]) -> Result<Self, String> {
        let Compact {
            index_version,
            id,
            language,
            strings,
            mut symbols,
            entry_points,
            exports,
            chunks,
            diagnostics,
            extensions,
        } = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
        let points = match (index_version, entry_points) {
            (1, None) => vec![],
            (2, Some(points)) => points,
            _ => return Err("Unsupported compact Grain package index".into()),
        };
        let prefix = format!("{}#", id.coordinate());
        let mut ids = HashMap::with_capacity(symbols.len());
        let count = symbols.len();
        for (i, s) in symbols.iter_mut().enumerate() {
            if s.name >= strings.len()
                || s.kind >= strings.len()
                || s.path.iter().any(|&p| p >= strings.len())
                || matches!(s.parent, Some(Parent::Number(n)) if n >= count)
                || s.flags >= 64
                || s.chunk >= chunks.len()
            {
                return Err("Invalid compact Grain symbol".into());
            }
            if s.flags & 32 != 0 {
                s.id.insert_str(0, &prefix);
            }
            if ids.insert(s.id.clone(), i).is_some() {
                return Err("Duplicate Grain symbol".into());
            }
        }
        let levels = effective(&symbols, &ids);
        let mut groups = Vec::new();
        let mut keys = BTreeMap::new();
        let mut group = |entry: &EntryPoint| {
            let mut key = entry.clone();
            key.conditions.sort_unstable();
            key.conditions.dedup();
            *keys.entry(key).or_insert_with(|| {
                groups.push(Group {
                    entry: entry.clone(),
                    rows: vec![],
                    highest: None,
                    by_root: OnceLock::new(),
                });
                groups.len() - 1
            })
        };
        let root = EntryPoint {
            path: ".".into(),
            conditions: vec![],
        };
        let mut defaults = None;
        let mut seen = vec![None; points.len()];
        let mut routes = Vec::with_capacity(exports.len());
        let mut full = Vec::new();
        let mut full_paths = Vec::new();
        // Assign group ordinals in first non-glob export order.
        for row in exports {
            let (symbol, group, release, source) = match row {
                Row::Local(signed) | Row::Routed(signed, _) => {
                    let n = if signed < 0 { !signed } else { signed } as usize;
                    if n >= count {
                        return Err("Invalid compact Grain export".into());
                    }
                    let (g, point) = if let Row::Routed(_, p) = row {
                        if p >= points.len() {
                            return Err("Invalid compact Grain entry point".into());
                        }
                        (
                            *seen[p].get_or_insert_with(|| group(&points[p])),
                            (p + 1) as i32,
                        )
                    } else {
                        (*defaults.get_or_insert_with(|| group(&root)), 0)
                    };
                    (
                        Some(n),
                        g,
                        levels[n],
                        Source::Local(if signed < 0 { !point } else { point }),
                    )
                }
                Row::Full(value) => {
                    let parse = |name: &str| value.get(name).cloned();
                    let path: Vec<String> =
                        serde_json::from_value(parse("path").ok_or("Missing export path")?)
                            .map_err(|e| e.to_string())?;
                    let entry: Option<EntryPoint> = parse("entry_point")
                        .map(serde_json::from_value)
                        .transpose()
                        .map_err(|e| e.to_string())?;
                    let release: Release = parse("release")
                        .map(serde_json::from_value)
                        .transpose()
                        .map_err(|e| e.to_string())?
                        .unwrap_or_default();
                    let symbol = value["target"]["target"]
                        .as_str()
                        .and_then(|id| ids.get(id).copied());
                    let (g, level) = if value["glob"] == true {
                        (usize::MAX, None)
                    } else {
                        (
                            group(entry.as_ref().unwrap_or(&root)),
                            symbol.map_or(Some(release), |n| levels[n].map(|v| v.min(release))),
                        )
                    };
                    full_paths.push(path);
                    full.push(value);
                    (symbol, g, level, Source::Full(full.len() - 1))
                }
            };
            routes.push(Route {
                symbol,
                group,
                release,
                source,
            });
        }
        let mut aliases = vec![vec![]; count];
        for (i, r) in routes.iter().enumerate() {
            if r.release.is_none() {
                continue;
            }
            let group = &mut groups[r.group];
            group.highest = group.highest.max(r.release);
            group.rows.push(i);
            if let Some(n) = r.symbol {
                aliases[n].push(i);
            }
        }
        let header = json!([{"id":id,"language":language,"chunks":chunks,
            "extensions":extensions,"symbols":[],"exports":full}, points,
            groups.iter().map(|g| (&g.entry,g.highest)).collect::<Vec<_>>()])
        .to_string();
        Ok(Self {
            header,
            diagnostics,
            symbols,
            strings,
            ids,
            groups,
            routes,
            aliases,
            members: OnceLock::new(),
            full_paths,
        })
    }

    fn summary(&self, n: usize) -> Summary<'_> {
        let s = &self.symbols[n];
        Summary {
            id: &s.id,
            name: &self.strings[s.name],
            kind: &self.strings[s.kind],
            path: s.path.iter().map(|&i| self.strings[i].as_str()).collect(),
            parent: s.parent(&self.symbols),
            visibility: VISIBILITY[(s.flags & 3) as usize],
            release: s.release(),
            hidden: s.flags & 16 != 0,
            overload: s.overload,
            chunk: s.chunk,
        }
    }

    pub fn find(&self, id: &str) -> Option<Summary<'_>> {
        self.ids.get(id).map(|&n| self.summary(n))
    }

    pub fn summaries(&self, parent: Option<&str>) -> Vec<Summary<'_>> {
        let Some(parent) = parent else {
            return (0..self.symbols.len()).map(|i| self.summary(i)).collect();
        };
        let members = self.members.get_or_init(|| {
            let mut members = HashMap::<String, Vec<usize>>::new();
            for (i, symbol) in self.symbols.iter().enumerate() {
                if let Some(id) = symbol.parent(&self.symbols) {
                    if let Some(rows) = members.get_mut(id) {
                        rows.push(i);
                    } else {
                        members.insert(id.to_owned(), vec![i]);
                    }
                }
            }
            members
        });
        members
            .get(parent)
            .into_iter()
            .flatten()
            .map(|&i| self.summary(i))
            .collect()
    }

    fn candidates<'a>(&'a self, group: &'a Group, path: &[String]) -> &'a [usize] {
        let Some(root) = path.first() else {
            return &group.rows;
        };
        let buckets = group.by_root.get_or_init(|| {
            let mut buckets = HashMap::<String, Vec<usize>>::new();
            for &i in &group.rows {
                let r = &self.routes[i];
                let first = match r.source {
                    Source::Local(_) => self.symbols[r.symbol.unwrap()]
                        .path
                        .first()
                        .map(|&n| &self.strings[n]),
                    Source::Full(n) => self.full_paths[n].first(),
                };
                if let Some(key) = first {
                    if let Some(rows) = buckets.get_mut(key) {
                        rows.push(i);
                    } else {
                        buckets.insert(key.clone(), vec![i]);
                    }
                }
            }
            buckets
        });
        buckets.get(root).map_or(&[], Vec::as_slice)
    }

    fn matches(&self, r: &Route, action: &str, path: &[String], depth: usize) -> bool {
        let size = match r.source {
            Source::Local(_) => self.symbols[r.symbol.unwrap()].path.len(),
            Source::Full(i) => self.full_paths[i].len(),
        };
        if action == "walk" {
            return size <= depth;
        }
        if size != path.len() + usize::from(action == "children") {
            return false;
        }
        match r.source {
            Source::Local(_) => self.symbols[r.symbol.unwrap()]
                .path
                .iter()
                .zip(path)
                .all(|(&i, p)| self.strings[i] == *p),
            Source::Full(i) => self.full_paths[i].starts_with(path),
        }
    }

    pub fn query(
        &self,
        action: &str,
        path: &[String],
        groups: &[u32],
        minimum: u32,
        depth: u32,
    ) -> serde_json::Result<String> {
        let visible = |r: &&Route| r.release.is_some_and(|v| v as u32 >= minimum);
        let mut rows = Vec::new();
        if action == "all" {
            rows.extend(&self.routes);
        } else if action == "aliases" {
            if let Some(&n) = path.first().and_then(|s| self.ids.get(s)) {
                rows.extend(
                    self.aliases[n]
                        .iter()
                        .map(|&i| &self.routes[i])
                        .filter(visible)
                        .filter(|r| groups.contains(&(r.group as u32))),
                );
            }
        } else {
            for &g in groups {
                if let Some(group) = self.groups.get(g as usize) {
                    rows.extend(
                        self.candidates(group, path)
                            .iter()
                            .map(|&i| &self.routes[i])
                            .filter(visible)
                            .filter(|r| self.matches(r, action, path, depth as usize)),
                    );
                }
            }
        }
        // Transfer a single packed batch. An integer encodes a local entry
        // point and type-only flag. A singleton array indexes a full export.
        #[derive(Serialize)]
        #[serde(untagged)]
        enum Code {
            Local(i32),
            Full([usize; 1]),
        }
        let result: Vec<_> = rows
            .into_iter()
            .map(|r| {
                let code = match r.source {
                    Source::Local(p) => Code::Local(p),
                    Source::Full(i) => Code::Full([i]),
                };
                (r.symbol.map(|n| self.summary(n)), code, r.release)
            })
            .collect();
        serde_json::to_string(&result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Value {
        json!({
            "index_version": 2, "language":"typescript",
            "id":{"ecosystem":"npm","name":"fixture","version":"1.0.0"},
            "strings":["A","B","class","method"], "chunks":["chunks/0000000000000000-0.json"],
            "symbols":[["A",0,2,[0],null,43,null,0], ["B",1,3,[0,1],0,47,null,0]],
            "entry_points":[{"path":"./api"}],
            "exports":[[0,0],[-2,0],{"path":["alias"],"target":{"target":"npm:fixture@1.0.0#B"}}],
            "extensions":{}, "diagnostics":[]
        })
    }

    fn parse(data: &Value) -> Result<Index, String> {
        Index::parse(&serde_json::to_vec(data).unwrap())
    }

    #[test]
    fn parent_release_limits_paths_and_aliases() {
        let index = parse(&fixture()).unwrap();
        let path = ["A".into(), "B".into()];
        assert_eq!(index.query("lookup", &path, &[0], 3, 0).unwrap(), "[]");
        let result = index.query("children", &path[..1], &[0], 2, 0).unwrap();
        assert_eq!(result, index.query("lookup", &path, &[0], 2, 0).unwrap());
        let rows: Value = serde_json::from_str(&result).unwrap();
        assert_eq!(rows[0][0]["parent"], "npm:fixture@1.0.0#A");
        assert_eq!(rows[0][1], -2);
        assert_eq!(rows[0][2], "beta");
        let id = ["npm:fixture@1.0.0#B".into()];
        let aliases: Value =
            serde_json::from_str(&index.query("aliases", &id, &[0, 1], 2, 0).unwrap()).unwrap();
        assert_eq!(aliases.as_array().unwrap().len(), 2);
        assert_eq!(aliases[1][1], json!([0]));
    }

    #[test]
    fn malformed_ordinals_are_rejected_before_lookup() {
        for row in [
            json!([-2147483648, 0]),
            json!([2, 0]),
            json!([-2, 1]),
            json!([0, 0, 0]),
        ] {
            let mut data = fixture();
            data["exports"][0] = row;
            assert!(parse(&data).is_err());
        }
        for (field, bad) in [
            (1, json!(4)),
            (3, json!([4])),
            (4, json!(2)),
            (5, json!(64)),
            (7, json!(1)),
        ] {
            let mut data = fixture();
            data["symbols"][0][field] = bad;
            assert!(parse(&data).is_err());
        }
    }

    #[test]
    fn cycles_and_hidden_ancestors_do_not_leak_routes() {
        let mut data = fixture();
        data["symbols"][0][4] = json!(1);
        let index = parse(&data).unwrap();
        assert_eq!(
            index.query("walk", &[], &[0, 1], 0, u32::MAX).unwrap(),
            "[]"
        );
        data["symbols"][0][4] = Value::Null;
        data["symbols"][0][5] = json!(63);
        let index = parse(&data).unwrap();
        assert_eq!(
            index.query("walk", &[], &[0, 1], 0, u32::MAX).unwrap(),
            "[]"
        );
    }
}
