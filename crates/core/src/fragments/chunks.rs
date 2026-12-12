use std::{
    collections::{BTreeMap, HashMap, hash_map::Entry},
    path::Path,
    sync::mpsc::sync_channel,
    thread,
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
    let _phase = crate::profile::phase("fragments.chunks");
    let workers = if symbols.len() >= 4096 {
        thread::available_parallelism().map_or(0, |cores| (cores.get() - 1).min(3))
    } else {
        0
    };
    write_with_workers(symbols, directory, workers)
}

fn write_with_workers<'a>(
    symbols: &[&'a Symbol],
    directory: &Path,
    workers: usize,
) -> Result<Chunks<'a>> {
    thread::scope(|scope| {
        let mut senders = Vec::new();
        let mut writers = Vec::new();
        for _ in 0..workers {
            // Bound memory even when serialization outruns the filesystem.
            let (sender, receiver) = sync_channel::<(usize, Vec<u8>)>(2);
            let Ok(writer) = thread::Builder::new().spawn_scoped(scope, move || {
                receiver
                    .into_iter()
                    .map(|(ordinal, body)| {
                        Ok((ordinal, write_fragment_bytes(directory, "chunks", &body)?))
                    })
                    .collect::<Result<Vec<_>>>()
            }) else {
                break;
            };
            writers.push(writer);
            senders.push(sender);
        }
        let mut output = Chunks::default();
        // Assign ordinals in encoding order, independent of I/O completion.
        let encoded = encode_chunks(symbols, |mut chunk| {
            if chunk.symbols.is_empty() {
                return Ok(());
            }
            chunk.body.push(b']');
            let ordinal = output.files.len();
            output
                .assignments
                .extend(chunk.symbols.into_iter().map(|id| (id, ordinal)));
            if senders.is_empty() {
                output
                    .files
                    .push(write_fragment_bytes(directory, "chunks", &chunk.body)?);
            } else {
                senders[ordinal % senders.len()]
                    .send((ordinal, chunk.body))
                    .map_err(|_| anyhow::anyhow!("chunk writer stopped"))?;
                output.files.push(String::new());
            }
            Ok(())
        });
        drop(senders);
        // Propagate the underlying I/O error before any disconnected sender error.
        for writer in writers {
            for (ordinal, file) in writer
                .join()
                .map_err(|_| anyhow::anyhow!("chunk writer panicked"))??
            {
                output.files[ordinal] = file;
            }
        }
        encoded?;
        Ok(output)
    })
}

fn encode_chunks<'a>(
    symbols: &[&'a Symbol],
    mut write: impl FnMut(Chunk<'a>) -> Result<()>,
) -> Result<()> {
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
                write(std::mem::take(&mut chunk))?;
            }
            chunk.push(&symbol.id, &encoded);
        }
        if dedicated {
            write(chunk)?;
        } else {
            pooled_bytes += chunk.body.len();
            // Stable buckets keep edits to small families from shifting unrelated chunks.
            let pool = pools
                .entry(digest(root.0.as_bytes()) % POOL_COUNT)
                .or_default();
            if !pool.fits(chunk.body.len() - 1, POOLED_CHUNK_LIMIT) {
                write(std::mem::take(pool))?;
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
        write(combined)?;
    } else {
        for pool in pools.into_values() {
            write(pool)?;
        }
    }
    Ok(())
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn parallel_writes_preserve_ordinals_bytes_and_collision_checks() -> Result<()> {
        let symbols: Vec<Symbol> = (0..48)
            .map(|i| {
                let size = match i {
                    0 | 1 => FAMILY_CHUNK_LIMIT / 2,
                    2..=20 => POOLED_FAMILY_LIMIT,
                    _ => 2048,
                };
                serde_json::from_value(serde_json::json!({
                    "id": format!("item{i:02}"), "name": "item", "path": ["item"],
                    "parent": (i == 1).then_some("item00"),
                    "kind": "class", "visibility": "public", "release": "public",
                    "signature": {"text": "class item"},
                    "documentation": {"markdown": "x".repeat(size), "summary": ""}
                }))
                .unwrap()
            })
            .collect();
        let symbols: Vec<_> = symbols.iter().collect();
        let serial = tempfile::tempdir()?;
        let parallel = tempfile::tempdir()?;
        for dir in [&serial, &parallel] {
            fs::create_dir(dir.path().join("chunks"))?;
        }
        let expected = write_with_workers(&symbols, serial.path(), 0)?;
        let actual = write_with_workers(&symbols, parallel.path(), 3)?;
        assert!(expected.files.len() > 20);
        assert_eq!(actual.files, expected.files);
        assert_eq!(actual.assignments, expected.assignments);
        for file in &expected.files {
            assert_eq!(
                fs::read(serial.path().join(file))?,
                fs::read(parallel.path().join(file))?
            );
        }

        let collision = parallel.path().join(&expected.files[0]);
        fs::write(&collision, "existing")?;
        let error = write_with_workers(&symbols, parallel.path(), 3)
            .err()
            .unwrap();
        assert!(error.to_string().contains("fragment collision"), "{error}");
        assert_eq!(fs::read_to_string(collision)?, "existing");
        Ok(())
    }
}
