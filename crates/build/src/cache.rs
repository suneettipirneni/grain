//! Disposable, content-verified task results. Entries are replaced atomically; failures are misses.
use crate::digest;
use anyhow::{Result, ensure};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::OnceLock,
};

pub type Inputs = BTreeMap<String, String>;
#[derive(Serialize, Deserialize)]
struct Entry {
    version: u32,
    inputs: Inputs,
    checksum: String,
    payload: String,
}
fn checksum(inputs: &Inputs, payload: &str) -> String {
    let mut hash = blake3::Hasher::new();
    hash.update(b"grain-task-v2\0");
    hash.update(&serde_json::to_vec(inputs).expect("string map is serializable"));
    hash.update(b"\0");
    hash.update(payload.as_bytes());
    hash.finalize().to_hex().to_string()
}
#[derive(Clone)]
pub struct Cache {
    root: PathBuf,
}
pub struct Lookup<T> {
    pub value: Option<T>,
    pub reason: String,
}
impl Cache {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }
    pub fn path(&self, id: &str) -> PathBuf {
        self.root.join(format!("{}.json", digest(id.as_bytes())))
    }
    pub fn read<T: DeserializeOwned>(&self, id: &str, inputs: &Inputs) -> Lookup<T> {
        self.read_with(id, &mut inputs.clone(), |_, _| {})
    }
    pub fn read_with<T: DeserializeOwned>(
        &self,
        id: &str,
        inputs: &mut Inputs,
        prepare: impl FnOnce(&T, &mut Inputs),
    ) -> Lookup<T> {
        let path = self.path(id);
        let bytes = match fs::read(&path) {
            Ok(bytes) => bytes,
            Err(e) => {
                return Lookup {
                    value: None,
                    reason: if e.kind() == std::io::ErrorKind::NotFound {
                        "executed: no cached result".into()
                    } else {
                        "executed: unreadable cache entry".into()
                    },
                };
            }
        };
        let entry = serde_json::from_slice::<Entry>(&bytes)
            .ok()
            .filter(|e| e.version == 2 && checksum(&e.inputs, &e.payload) == e.checksum);
        let Some(entry) = entry else {
            return Lookup {
                value: None,
                reason: "executed: corrupt or incompatible cache entry".into(),
            };
        };
        let value: T = match serde_json::from_str(&entry.payload) {
            Ok(v) => v,
            Err(_) => {
                return Lookup {
                    value: None,
                    reason: "executed: invalid cached result".into(),
                };
            }
        };
        prepare(&value, inputs);
        let changed: Vec<_> = inputs
            .keys()
            .chain(entry.inputs.keys())
            .filter(|key| inputs.get(*key) != entry.inputs.get(*key))
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .cloned()
            .collect();
        if !changed.is_empty() {
            return Lookup {
                value: None,
                reason: format!("executed: changed inputs: {}", changed.join(", ")),
            };
        }
        Lookup {
            value: Some(value),
            reason: "reused: inputs and cached result verified".into(),
        }
    }
    pub fn write<T: Serialize>(&self, id: &str, inputs: Inputs, value: &T) -> Result<()> {
        fs::create_dir_all(&self.root)?;
        let payload = serde_json::to_string(value)?;
        let entry = Entry {
            version: 2,
            checksum: checksum(&inputs, &payload),
            inputs,
            payload,
        };
        let bytes = serde_json::to_vec(&entry)?;
        if fs::read(self.path(id)).ok().as_deref() == Some(bytes.as_slice()) {
            return Ok(());
        }
        let mut file = tempfile::NamedTempFile::new_in(&self.root)?;
        use std::io::Write;
        file.write_all(&bytes)?;
        // Cache durability is optional: atomic replacement plus the envelope digest turns
        // any power-loss damage into a miss without an fsync for every derived page.
        file.persist(self.path(id))?;
        Ok(())
    }
    pub fn inputs(&self, id: &str) -> Option<Inputs> {
        let entry: Entry = serde_json::from_slice(&fs::read(self.path(id)).ok()?).ok()?;
        (entry.version == 2 && checksum(&entry.inputs, &entry.payload) == entry.checksum)
            .then_some(entry.inputs)
    }
    /// Read metadata for dependency discovery, never for authorizing a hit by itself.
    pub fn previous<T: DeserializeOwned>(&self, id: &str) -> Option<T> {
        let entry: Entry = serde_json::from_slice(&fs::read(self.path(id)).ok()?).ok()?;
        if entry.version != 2 || checksum(&entry.inputs, &entry.payload) != entry.checksum {
            return None;
        }
        serde_json::from_str(&entry.payload).ok()
    }
}
/// Includes renderer/adapters compiled into the running executable, including development builds.
pub fn engine_fingerprint() -> &'static str {
    static ID: OnceLock<String> = OnceLock::new();
    ID.get_or_init(|| {
        std::env::current_exe()
            .ok()
            .and_then(|p| fs::read(p).ok())
            .map(|b| digest(&b))
            .unwrap_or_else(|| format!("unidentified-{}", std::process::id()))
    })
}

/// Hash the complete input tree, including file names and symlink destinations. Exclusions are explicit.
/// Missing paths are inputs too, so additions invalidate a previously successful result.
#[derive(Default, Serialize, Deserialize)]
pub struct HashMemo(BTreeMap<PathBuf, (String, String)>);
fn stamp(metadata: &fs::Metadata) -> String {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        format!(
            "{}:{}:{}:{}:{}:{}:{}",
            metadata.dev(),
            metadata.ino(),
            metadata.len(),
            metadata.mtime(),
            metadata.mtime_nsec(),
            metadata.ctime(),
            metadata.ctime_nsec()
        )
    }
    #[cfg(not(unix))]
    {
        let _ = metadata;
        String::new()
    }
}
pub fn snapshot(roots: &[PathBuf], excluded: &[PathBuf]) -> Result<Inputs> {
    snapshot_memo(roots, excluded, &mut HashMemo::default())
}
pub fn snapshot_memo(
    roots: &[PathBuf],
    excluded: &[PathBuf],
    memo: &mut HashMemo,
) -> Result<Inputs> {
    fn visit(
        path: &Path,
        excluded: &[PathBuf],
        seen: &mut std::collections::BTreeSet<PathBuf>,
        out: &mut Inputs,
        memo: &mut HashMemo,
    ) -> Result<()> {
        if excluded.iter().any(|p| path.starts_with(p)) {
            return Ok(());
        }
        let metadata = match fs::symlink_metadata(path) {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                out.insert(path.to_string_lossy().into(), "missing".into());
                return Ok(());
            }
            Err(e) => return Err(e.into()),
        };
        if metadata.file_type().is_symlink() {
            let dest = fs::read_link(path)?;
            out.insert(
                path.to_string_lossy().into(),
                format!("symlink:{}", dest.display()),
            );
            let target = if dest.is_absolute() {
                dest
            } else {
                path.parent().unwrap().join(dest)
            };
            return visit(&crate::absolute(&target)?, excluded, seen, out, memo);
        }
        if !seen.insert(path.to_owned()) {
            return Ok(());
        }
        if metadata.is_file() {
            let before = stamp(&metadata);
            let cached = memo
                .0
                .get(path)
                .filter(|(stamp, _)| !before.is_empty() && stamp == &before)
                .map(|(_, hash)| hash.clone());
            let hash = if let Some(hash) = cached {
                hash
            } else {
                let bytes = fs::read(path)?;
                ensure!(
                    before == stamp(&fs::metadata(path)?),
                    "input changed while hashing {}",
                    path.display()
                );
                let hash = digest(&bytes);
                memo.0.insert(path.to_owned(), (before, hash.clone()));
                hash
            };
            out.insert(path.to_string_lossy().into(), hash);
        } else if metadata.is_dir() {
            out.insert(path.to_string_lossy().into(), "directory".into());
            for item in fs::read_dir(path)? {
                let item = item?;
                if [".git", ".grain", "target", ".turbo", ".pnpm-store"]
                    .contains(&item.file_name().to_string_lossy().as_ref())
                {
                    continue;
                }
                visit(&item.path(), excluded, seen, out, memo)?;
            }
        } else {
            ensure!(false, "unsupported cache input {}", path.display());
        }
        Ok(())
    }
    let mut out = Inputs::new();
    let mut seen = std::collections::BTreeSet::new();
    for root in roots {
        visit(&crate::absolute(root)?, excluded, &mut seen, &mut out, memo)?;
    }
    Ok(out)
}

/// Reserve a dedicated cache directory before writing task data into it.
pub fn prepare_cache(root: &Path, content: &Path, output: &Path) -> Result<()> {
    let root = crate::absolute(root)?;
    let content = content.canonicalize()?;
    let output = crate::absolute(output)?;
    ensure!(
        !root.starts_with(&content)
            && !content.starts_with(&root)
            && !root.starts_with(&output)
            && !output.starts_with(&root),
        "cache must not overlap content or output"
    );
    let marker = root.join(".grain-cache");
    if root.exists() && fs::read_dir(&root)?.next().is_some() {
        ensure!(
            fs::read_to_string(&marker).ok().as_deref() == Some("grain-task-cache-1\n"),
            "cache directory is not owned by Grain; choose an empty directory: {}",
            root.display()
        );
    } else {
        fs::create_dir_all(&root)?;
        fs::write(marker, "grain-task-cache-1\n")?;
    }
    Ok(())
}

/// Resolution directories need only name/link listings; actual dependency contents are declared separately.
pub fn directory_listing(path: &Path) -> Result<String> {
    let mut entries = Vec::new();
    if path.is_dir() {
        for entry in fs::read_dir(path)? {
            let entry = entry?;
            let name = entry.file_name();
            if name.to_string_lossy().starts_with('.') {
                continue;
            }
            entries.push(format!(
                "{}:{:?}",
                name.to_string_lossy(),
                fs::read_link(entry.path()).ok()
            ));
            if name.to_string_lossy().starts_with('@') && entry.path().is_dir() {
                for child in fs::read_dir(entry.path())? {
                    let child = child?;
                    entries.push(format!(
                        "{}/{}:{:?}",
                        name.to_string_lossy(),
                        child.file_name().to_string_lossy(),
                        fs::read_link(child.path()).ok()
                    ));
                }
            }
        }
    }
    entries.sort();
    Ok(digest(&serde_json::to_vec(&entries)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn metadata_memo_detects_same_size_edits_even_with_restored_mtime() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("source");
        fs::write(&path, "before").unwrap();
        let modified = fs::metadata(&path).unwrap().modified().unwrap();
        let mut memo = HashMemo::default();
        let before = snapshot_memo(std::slice::from_ref(&path), &[], &mut memo).unwrap();
        fs::write(&path, "after!").unwrap();
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_times(fs::FileTimes::new().set_modified(modified))
            .unwrap();
        let after = snapshot_memo(std::slice::from_ref(&path), &[], &mut memo).unwrap();
        assert_ne!(before, after);
        fs::remove_file(&path).unwrap();
        assert_ne!(after, snapshot_memo(&[path], &[], &mut memo).unwrap());
    }
    #[test]
    fn concurrent_atomic_writers_and_interrupted_temp_files_are_safe() {
        let root = tempfile::tempdir().unwrap();
        let cache = Cache::new(root.path().into());
        let inputs = Inputs::from([("source".into(), "hash".into())]);
        fs::write(root.path().join(".tmp-interrupted"), "partial").unwrap();
        std::thread::scope(|scope| {
            for value in ["first", "second"] {
                let cache = &cache;
                let inputs = &inputs;
                scope.spawn(move || {
                    cache.write("task", inputs.clone(), &value).unwrap();
                });
            }
        });
        assert!(matches!(
            cache.read::<String>("task", &inputs).value.as_deref(),
            Some("first" | "second")
        ));
        fs::write(cache.path("task"), "partial").unwrap();
        assert!(cache.read::<String>("task", &inputs).value.is_none());
    }
}
