use std::{
    collections::{BTreeMap, HashMap},
    fs,
    io::Write,
    path::Path,
};

use anyhow::{Result, ensure};
use grain_model::{Symbol, SymbolId};
use rayon::prelude::*;

use super::{digest, write_fragment_bytes};

const POOLED_FAMILY_LIMIT: usize = 12 * 1024;
const POOLED_CHUNK_LIMIT: usize = 32 * 1024;
const FAMILY_CHUNK_LIMIT: usize = 256 * 1024;
const POOL_COUNT: u64 = 64;

#[derive(Default)]
pub(super) struct Chunks<'a> {
    pub(super) files: Vec<String>,
    pub(super) numbers: HashMap<&'a SymbolId, usize>,
    pub(super) assignments: Vec<usize>,
}

// A fresh publication can commit all chunks with one directory rename.
// Only this package writes into the staging directory. The manifest is still
// published last, after all package indexes have succeeded.
pub(super) fn publish<'a>(symbols: &[&'a Symbol], directory: &Path) -> Result<Chunks<'a>> {
    let target = directory.join("chunks");
    if symbols.len() >= 1024 && !target.try_exists()? {
        let stage = tempfile::Builder::new()
            .prefix(".chunks-")
            .tempdir_in(directory)?;
        let chunks = write_chunks(symbols, directory, Some(stage.path()))?;
        match fs::rename(stage.path(), &target) {
            Ok(()) => {
                let _ = stage.keep();
                return Ok(chunks);
            }
            Err(error) if !target.is_dir() => return Err(error.into()),
            // Another publisher created the directory. Reuse its files only
            // through the normal collision-checked immutable writer.
            Err(_) => {}
        }
    }
    fs::create_dir_all(&target)?;
    write_chunks(symbols, directory, None)
}

fn write_staged(stage: &Path, bytes: &[u8]) -> Result<String> {
    let file = format!("{:016x}-{}.json", digest(bytes), bytes.len());
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    // Different chunks always have different first declaration IDs. An
    // existing filename here therefore signals a digest collision.
    options.open(stage.join(&file))?.write_all(bytes)?;
    Ok(format!("chunks/{file}"))
}

fn write_chunks<'a>(
    symbols: &[&'a Symbol],
    directory: &Path,
    stage: Option<&Path>,
) -> Result<Chunks<'a>> {
    let workers = if symbols.len() >= 1024 {
        std::thread::available_parallelism().map_or(0, |n| (n.get() - 1).min(6))
    } else {
        0
    };
    write_with_workers(symbols, directory, stage, workers)
}

type Queue = crossbeam_channel::Sender<(usize, Vec<u8>)>;

fn write_with_workers<'a>(
    symbols: &[&'a Symbol],
    directory: &Path,
    stage: Option<&Path>,
    workers: usize,
) -> Result<Chunks<'a>> {
    if workers == 0 {
        return encode_chunks(symbols, directory, None, stage);
    }
    // A single bounded queue lets the next free writer take the next body.
    // Do not stall the producer behind one slow filesystem operation.
    std::thread::scope(|scope| {
        let (send, receive) = crossbeam_channel::bounded::<(usize, Vec<u8>)>(workers * 12);
        let mut writers = Vec::new();
        for _ in 0..workers {
            let jobs = receive.clone();
            let Ok(writer) = std::thread::Builder::new().spawn_scoped(scope, move || {
                jobs.into_iter()
                    .map(|(ordinal, bytes)| {
                        let file = match stage {
                            Some(path) => write_staged(path, &bytes),
                            None => write_fragment_bytes(directory, "chunks", &bytes),
                        }?;
                        Ok((ordinal, file))
                    })
                    .collect::<Result<Vec<_>>>()
            }) else {
                break;
            };
            writers.push(writer);
        }
        // Disconnect the producer if all writers fail, even with a full queue.
        drop(receive);
        let mut result = encode_chunks(
            symbols,
            directory,
            (!writers.is_empty()).then_some(&send),
            stage,
        );
        drop(send);
        let _drain = crate::profile::phase("chunks.drain");
        for writer in writers {
            let files = writer
                .join()
                .map_err(|_| anyhow::anyhow!("chunk writer panicked"))??;
            if let Ok(chunks) = &mut result {
                for (ordinal, path) in files {
                    chunks.files[ordinal] = path;
                }
            }
        }
        result
    })
}

fn encode_chunks<'a>(
    symbols: &[&'a Symbol],
    directory: &Path,
    queue: Option<&Queue>,
    stage: Option<&Path>,
) -> Result<Chunks<'a>> {
    let numbers: HashMap<_, _> = symbols
        .iter()
        .enumerate()
        .map(|(i, s)| (&s.id, i))
        .collect();
    ensure!(
        numbers.len() == symbols.len(),
        "duplicate symbol in package fragments"
    );
    // Input is sorted by ID. Dense family buckets therefore preserve the
    // canonical root order without another tree of IDs and parent lookups.
    let mut roots = vec![Root::Unknown; symbols.len()];
    let mut families = vec![Vec::new(); symbols.len()];
    let mut trail = Vec::new();
    for row in 0..symbols.len() {
        let mut current = row;
        let root = loop {
            match roots[current] {
                Root::Known(root) => break root,
                // First repeated row wins a cycle, as in sorted ID traversal.
                Root::Visiting => break current,
                Root::Unknown => {}
            }
            roots[current] = Root::Visiting;
            trail.push(current);
            match symbols[current]
                .parent
                .as_ref()
                .and_then(|id| numbers.get(id))
            {
                Some(&parent) => current = parent,
                None => break current,
            }
        };
        for i in trail.drain(..) {
            roots[i] = Root::Known(root);
        }
        families[root].push(row);
    }
    let mut output = Chunks {
        numbers,
        assignments: vec![0; symbols.len()],
        files: Vec::new(),
    };
    let mut pools = BTreeMap::<_, Chunk>::new();
    let mut pooled_bytes = 0;
    // Encode in bounded batches and pack in root order. Even a family
    // spanning two batches keeps its position and chunk boundaries.
    let ordered: Vec<_> = families
        .into_iter()
        .enumerate()
        .filter(|(_, family)| !family.is_empty())
        .flat_map(|(root, family)| {
            std::iter::once(root)
                .chain(family.into_iter().filter(move |&m| m != root))
                .map(move |symbol| (root, symbol))
        })
        .collect();
    let mut chunk = Chunk::default();
    let mut dedicated = false;
    let batch = if queue.is_none() { 1 } else { 512 };
    let mut encoded = vec![Vec::new(); batch];
    for (batch_index, rows) in ordered.chunks(batch).enumerate() {
        let encode = |(bytes, (_, symbol)): (&mut Vec<u8>, &(usize, usize))| {
            if bytes.capacity() > FAMILY_CHUNK_LIMIT {
                *bytes = Vec::new();
            } else {
                bytes.clear();
            }
            serde_json::to_writer(bytes, symbols[*symbol])
        };
        if batch == 1 {
            encode((&mut encoded[0], &rows[0]))?;
        } else {
            encoded
                .par_iter_mut()
                .zip(rows.par_iter())
                .try_for_each(encode)?;
        }
        for (i, (&(root, symbol), bytes)) in rows.iter().zip(&encoded).enumerate() {
            dedicated |= !chunk.fits(bytes.len(), POOLED_FAMILY_LIMIT);
            if dedicated && !chunk.fits(bytes.len(), FAMILY_CHUNK_LIMIT) {
                output.flush(&mut chunk, directory, queue, stage)?;
            }
            chunk.push(symbol, bytes);
            if ordered
                .get(batch_index * batch + i + 1)
                .is_some_and(|next| next.0 == root)
            {
                continue;
            }
            if dedicated {
                output.flush(&mut chunk, directory, queue, stage)?;
            } else {
                pooled_bytes += chunk.body.len();
                // Stable buckets keep edits to small families from shifting unrelated chunks.
                let pool = pools
                    .entry(digest(symbols[root].id.0.as_bytes()) % POOL_COUNT)
                    .or_default();
                if !pool.fits(chunk.body.len() - 1, POOLED_CHUNK_LIMIT) {
                    output.flush(pool, directory, queue, stage)?;
                }
                pool.append(std::mem::take(&mut chunk));
            }
            dedicated = false;
        }
    }
    // Small packages can fit every pooled family in a single chunk.
    if pooled_bytes < POOLED_CHUNK_LIMIT {
        let mut combined = Chunk::default();
        for pool in pools.into_values() {
            combined.append(pool);
        }
        output.flush(&mut combined, directory, queue, stage)?;
    } else {
        for mut pool in pools.into_values() {
            output.flush(&mut pool, directory, queue, stage)?;
        }
    }
    Ok(output)
}

#[derive(Clone, Copy)]
enum Root {
    Unknown,
    Visiting,
    Known(usize),
}

#[derive(Default)]
struct Chunk {
    body: Vec<u8>,
    symbols: Vec<usize>,
}

impl Chunk {
    fn fits(&self, additional: usize, limit: usize) -> bool {
        self.body.len() + additional + 2 <= limit
    }

    fn append_bytes(&mut self, bytes: &[u8]) {
        self.body
            .push(if self.symbols.is_empty() { b'[' } else { b',' });
        self.body.extend_from_slice(bytes);
    }

    fn push(&mut self, id: usize, bytes: &[u8]) {
        self.append_bytes(bytes);
        self.symbols.push(id);
    }

    fn append(&mut self, chunk: Chunk) {
        self.append_bytes(&chunk.body[1..]);
        self.symbols.extend(chunk.symbols);
    }
}

impl<'a> Chunks<'a> {
    fn flush(
        &mut self,
        chunk: &mut Chunk,
        directory: &Path,
        queue: Option<&Queue>,
        stage: Option<&Path>,
    ) -> Result<()> {
        if chunk.symbols.is_empty() {
            return Ok(());
        }
        chunk.body.push(b']');
        let ordinal = self.files.len();
        if let Some(queue) = queue {
            queue
                .send((ordinal, std::mem::take(&mut chunk.body)))
                .map_err(|_| anyhow::anyhow!("chunk writer stopped"))?;
            self.files.push(String::new());
        } else if let Some(stage) = stage {
            self.files.push(write_staged(stage, &chunk.body)?);
        } else {
            self.files
                .push(write_fragment_bytes(directory, "chunks", &chunk.body)?);
        }
        for row in chunk.symbols.drain(..) {
            self.assignments[row] = ordinal;
        }
        chunk.body.clear();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn large_package_preserves_serial_order_and_reports_write_errors() {
        let model: grain_model::ApiModel = serde_json::from_str(include_str!(
            "../../../../fixtures/generator-api/model.json"
        ))
        .unwrap();
        let template = &model.packages[0].symbols[0];
        let mut symbols = Vec::new();
        for i in 0..1100 {
            let mut symbol = template.clone();
            symbol.id = SymbolId(format!("item-{i:04}"));
            symbol.parent = None;
            symbol.documentation.markdown = "x".repeat(1024);
            symbols.push(symbol);
        }
        let symbols: Vec<_> = symbols.iter().collect();
        let dir = tempfile::tempdir().unwrap();
        let failed = write_chunks(&symbols, dir.path(), None).err().unwrap();
        assert!(failed.downcast_ref::<std::io::Error>().is_some());
        std::fs::create_dir(dir.path().join("chunks")).unwrap();
        let serial = encode_chunks(&symbols, dir.path(), None, None).unwrap();
        let parallel = write_chunks(&symbols, dir.path(), None).unwrap();
        assert!(serial.files.len() > 3);
        let fresh = tempfile::tempdir().unwrap();
        let staged = publish(&symbols, fresh.path()).unwrap();
        assert_eq!(serial.files, staged.files);
        for file in &staged.files {
            assert_eq!(
                fs::read(fresh.path().join(file)).unwrap(),
                fs::read(dir.path().join(file)).unwrap()
            );
        }
        assert_eq!(serial.files, parallel.files);
        assert_eq!(serial.assignments, parallel.assignments);
    }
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
        let expected = write_with_workers(&symbols, serial.path(), None, 0)?;
        let actual = write_with_workers(&symbols, parallel.path(), None, 3)?;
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
        let error = write_with_workers(&symbols, parallel.path(), None, 3)
            .err()
            .unwrap();
        assert!(error.to_string().contains("fragment collision"), "{error}");
        assert_eq!(fs::read_to_string(collision)?, "existing");
        Ok(())
    }
}
