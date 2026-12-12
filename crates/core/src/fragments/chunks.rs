use std::{
    collections::{BTreeMap, HashMap, hash_map::Entry},
    path::Path,
};

use anyhow::{Result, ensure};
use grain_model::{Symbol, SymbolId};

use super::{digest, write_fragment_bytes};

const POOLED_FAMILY_LIMIT: usize = 12 * 1024;
const POOLED_CHUNK_LIMIT: usize = 32 * 1024;
const FAMILY_CHUNK_LIMIT: usize = 256 * 1024;
const POOL_COUNT: u64 = 64;

#[derive(Default)]
pub(super) struct Chunks<'a> {
    pub(super) files: Vec<String>,
    pub(super) assignments: HashMap<&'a SymbolId, usize>,
}

pub(super) fn write_chunks<'a>(symbols: &[&'a Symbol], directory: &Path) -> Result<Chunks<'a>> {
    let by_id: HashMap<_, _> = symbols.iter().map(|&symbol| (&symbol.id, symbol)).collect();
    ensure!(
        by_id.len() == symbols.len(),
        "duplicate symbol in package fragments"
    );
    let mut roots = HashMap::with_capacity(symbols.len());
    let mut trail = Vec::new();
    let mut families = BTreeMap::<_, Vec<_>>::new();
    for &symbol in symbols {
        let root = family_root(&symbol.id, &by_id, &mut roots, &mut trail);
        families.entry(root).or_default().push(symbol);
    }

    let mut output = Chunks::default();
    let mut pools = BTreeMap::<_, Chunk>::new();
    let mut pooled_bytes = 0;
    let mut encoded = Vec::new();
    for (root, family) in families {
        let mut chunk = Chunk::default();
        let mut dedicated = false;
        // Most pages open the declaration before resolving its members.
        let ordered = std::iter::once(by_id[root])
            .chain(family.into_iter().filter(|member| &member.id != root));
        for symbol in ordered {
            encoded.clear();
            serde_json::to_writer(&mut encoded, symbol)?;
            dedicated |= !chunk.fits(encoded.len(), POOLED_FAMILY_LIMIT);
            if dedicated && !chunk.fits(encoded.len(), FAMILY_CHUNK_LIMIT) {
                output.flush(&mut chunk, directory)?;
            }
            chunk.push(&symbol.id, &encoded);
        }
        if dedicated {
            output.flush(&mut chunk, directory)?;
        } else {
            pooled_bytes += chunk.body.len();
            // Stable buckets keep edits to small families from shifting unrelated chunks.
            let pool = pools
                .entry(digest(root.0.as_bytes()) % POOL_COUNT)
                .or_default();
            if !pool.fits(chunk.body.len() - 1, POOLED_CHUNK_LIMIT) {
                output.flush(pool, directory)?;
            }
            pool.append(chunk);
        }
    }
    // Small packages can fit every pooled family in a single chunk.
    if pooled_bytes < POOLED_CHUNK_LIMIT {
        let mut combined = Chunk::default();
        for pool in pools.into_values() {
            combined.append(pool);
        }
        output.flush(&mut combined, directory)?;
    } else {
        for mut pool in pools.into_values() {
            output.flush(&mut pool, directory)?;
        }
    }
    Ok(output)
}

fn family_root<'a>(
    mut id: &'a SymbolId,
    by_id: &HashMap<&'a SymbolId, &'a Symbol>,
    roots: &mut HashMap<&'a SymbolId, Option<&'a SymbolId>>,
    trail: &mut Vec<&'a SymbolId>,
) -> &'a SymbolId {
    let root = loop {
        match roots.entry(id) {
            // Visiting the same ID twice denotes a cycle. Sorted traversal picks its root consistently.
            Entry::Occupied(entry) => break entry.get().unwrap_or(id),
            Entry::Vacant(entry) => {
                entry.insert(None);
                trail.push(id);
            }
        }
        match by_id[id]
            .parent
            .as_ref()
            .and_then(|parent| by_id.get(parent))
        {
            Some(parent) => id = &parent.id,
            None => break id,
        }
    };
    for id in trail.drain(..) {
        roots.insert(id, Some(root));
    }
    root
}

#[derive(Default)]
struct Chunk<'a> {
    body: Vec<u8>,
    symbols: Vec<&'a SymbolId>,
}

impl<'a> Chunk<'a> {
    fn fits(&self, additional: usize, limit: usize) -> bool {
        self.body.len() + additional + 2 <= limit
    }

    fn append_bytes(&mut self, bytes: &[u8]) {
        self.body
            .push(if self.symbols.is_empty() { b'[' } else { b',' });
        self.body.extend_from_slice(bytes);
    }

    fn push(&mut self, id: &'a SymbolId, bytes: &[u8]) {
        self.append_bytes(bytes);
        self.symbols.push(id);
    }

    fn append(&mut self, chunk: Chunk<'a>) {
        self.append_bytes(&chunk.body[1..]);
        self.symbols.extend(chunk.symbols);
    }
}

impl<'a> Chunks<'a> {
    fn flush(&mut self, chunk: &mut Chunk<'a>, directory: &Path) -> Result<()> {
        if chunk.symbols.is_empty() {
            return Ok(());
        }
        chunk.body.push(b']');
        let ordinal = self.files.len();
        self.files
            .push(write_fragment_bytes(directory, "chunks", &chunk.body)?);
        self.assignments
            .extend(chunk.symbols.drain(..).map(|id| (id, ordinal)));
        chunk.body.clear();
        Ok(())
    }
}
