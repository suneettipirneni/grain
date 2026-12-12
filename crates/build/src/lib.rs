//! Observable build tasks and owned, staged output publication.
mod cache;
pub use cache::{
    Cache, HashMemo, Inputs, Lookup, directory_listing, engine_fingerprint, prepare_cache,
    snapshot, snapshot_memo,
};

use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    path::{Component, Path, PathBuf},
};
use walkdir::WalkDir;

pub type Artifacts = BTreeMap<String, Vec<u8>>;
pub const MANIFEST: &str = ".grain-site.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Task {
    pub id: String,
    pub inputs: Vec<String>,
    pub outputs: Vec<String>,
    pub fingerprint: String,
    pub reason: String,
}

#[derive(Debug, Default, Serialize)]
pub struct Report {
    pub pages: usize,
    pub assets: usize,
    pub bytes: usize,
    pub stages_ms: BTreeMap<String, f64>,
    pub tasks: Vec<Task>,
    pub rendered_pages: usize,
    pub reused_pages: usize,
    pub extractor_runs: usize,
    pub extraction_cache_hits: usize,
    pub workers: usize,
    pub written_files: usize,
    pub reused_files: usize,
    pub removed_files: usize,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub diagnostics: Vec<String>,
}

#[derive(Deserialize, Serialize)]
struct Manifest {
    format_version: u32,
    files: BTreeMap<String, String>,
}

pub fn digest(bytes: &[u8]) -> String {
    blake3::hash(bytes).to_hex().to_string()
}

/// Resolve paths through existing ancestors so symlinked parents cannot evade overlap checks.
pub fn absolute(path: &Path) -> Result<PathBuf> {
    let path = if path.is_absolute() {
        path.to_owned()
    } else {
        std::env::current_dir()?.join(path)
    };
    let mut normalized = PathBuf::new();
    for part in path.components() {
        match part {
            Component::ParentDir => {
                normalized.pop();
            }
            Component::CurDir => {}
            _ => normalized.push(part),
        }
    }
    if normalized.exists() {
        return Ok(normalized.canonicalize()?);
    }
    let parent = absolute(
        normalized
            .parent()
            .context("output needs a parent directory")?,
    )?;
    Ok(parent.join(normalized.file_name().context("output needs a name")?))
}

pub fn validate_output(content: &Path, output: &Path) -> Result<PathBuf> {
    let root = content.canonicalize()?;
    let output = absolute(output)?;
    ensure!(
        output.parent().is_some() && output.file_name().is_some(),
        "output cannot be a filesystem root"
    );
    ensure!(
        !output.starts_with(&root) && !root.starts_with(&output),
        "output and content directories must not overlap"
    );
    ensure!(
        output != std::env::current_dir()?.canonicalize()?,
        "output cannot be the project directory"
    );
    Ok(output)
}

pub fn valid_artifact(path: &str) -> bool {
    !path.is_empty()
        && !path.contains('\\')
        && Path::new(path)
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
}

/// Stage the complete next generation, preserving unrelated files and refusing modified owned files.
/// Directory replacement rolls back on failure; the preview server uses an in-memory generation.
#[derive(Default, Debug)]
pub struct PublishStats {
    pub written: usize,
    pub reused: usize,
    pub removed: usize,
}
pub fn publish(output: &Path, artifacts: &Artifacts) -> Result<PublishStats> {
    for path in artifacts.keys() {
        ensure!(
            valid_artifact(path) && path != MANIFEST,
            "invalid artifact path {path}"
        );
    }
    let parent = output.parent().context("output needs a parent")?;
    fs::create_dir_all(parent)?;
    // Keep the lock file: unlinking it would let a third process lock a different inode.
    let lock_path = parent.join(format!(
        ".grain-{}.lock",
        &digest(output.as_os_str().as_encoded_bytes())[..16]
    ));
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(&lock_path)?;
    lock.try_lock()
        .context("another Grain process is publishing to this output")?;
    let recovery_path = parent.join(format!(
        ".grain-{}.transaction.json",
        &digest(output.as_os_str().as_encoded_bytes())[..16]
    ));
    recover(output, &recovery_path)?;
    let mut stats = PublishStats::default();
    let desired: BTreeMap<_, _> = artifacts
        .iter()
        .map(|(p, b)| (p.clone(), digest(b)))
        .collect();
    let mut reuse = std::collections::BTreeSet::new();
    let mut unchanged = false;
    let mut old_files = BTreeMap::new();
    let mut unowned = Vec::new();
    let stage = tempfile::Builder::new()
        .prefix(".grain-stage-")
        .tempdir_in(parent)?;
    if output.exists() {
        ensure!(
            output.is_dir(),
            "output is not a directory: {}",
            output.display()
        );
        let manifest_path = output.join(MANIFEST);
        let old = if manifest_path.exists() {
            let metadata = fs::symlink_metadata(&manifest_path)?;
            ensure!(
                !metadata.file_type().is_symlink(),
                "output manifest cannot be a symlink"
            );
            let manifest: Manifest = serde_json::from_slice(&fs::read(&manifest_path)?)
                .context("read previous output manifest")?;
            ensure!(
                manifest.format_version == 1 && manifest.files.keys().all(|p| valid_artifact(p)),
                "unsupported or invalid output manifest"
            );
            manifest.files
        } else {
            ensure!(
                fs::read_dir(output)?.next().is_none(),
                "refusing nonempty output without a Grain manifest: {}",
                output.display()
            );
            BTreeMap::new()
        };
        stats.removed = old.keys().filter(|p| !desired.contains_key(*p)).count();
        let mut present = std::collections::BTreeSet::new();
        for item in WalkDir::new(output).min_depth(1) {
            let item = item?;
            ensure!(
                !item.file_type().is_symlink(),
                "output contains a symlink: {}",
                item.path().display()
            );
            if !item.file_type().is_file() {
                continue;
            }
            let relative = item
                .path()
                .strip_prefix(output)?
                .to_string_lossy()
                .replace('\\', "/");
            if relative == MANIFEST {
                continue;
            }
            let bytes = fs::read(item.path())?;
            if let Some(expected) = old.get(&relative) {
                present.insert(relative.clone());
                ensure!(
                    &digest(&bytes) == expected,
                    "generated file was modified outside Grain: {relative}; move it before rebuilding"
                );
                if desired.get(&relative) == Some(expected) {
                    reuse.insert(relative.clone());
                }
            } else {
                ensure!(
                    !artifacts.contains_key(&relative),
                    "generated output conflicts with unowned file {relative}"
                );
                unowned.push(relative);
            }
        }
        unchanged = old == desired && present.len() == desired.len();
        old_files = old;
    }
    stats.reused = reuse.len();
    if unchanged {
        return Ok(stats);
    }
    if !reuse.is_empty() {
        // Small updates leave unchanged inodes alone. The journal restores every changed file
        // after interruption; the preview server still swaps a whole in-memory generation.
        return publish_changes(
            output,
            artifacts,
            &desired,
            &old_files,
            &reuse,
            stage.path(),
            &recovery_path,
            stats,
        );
    }
    for path in unowned {
        write_file(stage.path(), &path, &fs::read(output.join(&path))?)?;
    }
    let mut manifest = Manifest {
        format_version: 1,
        files: BTreeMap::new(),
    };
    for (path, bytes) in artifacts {
        if reuse.contains(path) {
            let target = stage.path().join(path);
            fs::create_dir_all(target.parent().unwrap())?;
            if fs::hard_link(output.join(path), &target).is_err() {
                write_file(stage.path(), path, bytes)?;
            }
        } else {
            write_file(stage.path(), path, bytes)?;
            stats.written += 1;
        }
        manifest.files.insert(path.clone(), desired[path].clone());
    }
    write_file(
        stage.path(),
        MANIFEST,
        &serde_json::to_vec_pretty(&manifest)?,
    )?;
    let backup = tempfile::Builder::new()
        .prefix(".grain-backup-")
        .tempdir_in(parent)?;
    let previous = backup.path().join("previous");
    let had_output = output.exists();
    let transaction = Transaction {
        backup: backup.path().to_owned(),
        stage: stage.path().to_owned(),
        changes: None,
        committed_manifest: None,
    };
    let mut journal = tempfile::NamedTempFile::new_in(parent)?;
    use std::io::Write;
    journal.write_all(&serde_json::to_vec(&transaction)?)?;
    journal.as_file().sync_all()?;
    journal.persist(&recovery_path)?;
    if had_output {
        fs::rename(output, &previous).context("stage previous output")?;
    }
    if let Err(error) = fs::rename(stage.path(), output) {
        if had_output && let Err(restore) = fs::rename(&previous, output) {
            let recovery = backup.keep();
            anyhow::bail!(
                "publish failed: {error}; restore failed: {restore}; previous output preserved at {}",
                recovery.join("previous").display()
            );
        }
        return Err(error).context("publish site generation");
    }
    if let Err(error) = fs::remove_file(recovery_path) {
        let location = backup.keep();
        return Err(error).with_context(|| {
            format!(
                "remove publication journal; backups retained at {}",
                location.display()
            )
        });
    }
    Ok(stats)
}

#[allow(clippy::too_many_arguments)] // Transaction inputs remain explicit at the publication boundary.
fn publish_changes(
    output: &Path,
    artifacts: &Artifacts,
    desired: &BTreeMap<String, String>,
    old: &BTreeMap<String, String>,
    reuse: &std::collections::BTreeSet<String>,
    stage: &Path,
    journal_path: &Path,
    mut stats: PublishStats,
) -> Result<PublishStats> {
    let backup = tempfile::Builder::new()
        .prefix(".grain-backup-")
        .tempdir_in(output.parent().unwrap())?;
    let mut changes: std::collections::BTreeSet<String> = desired
        .keys()
        .chain(old.keys())
        .filter(|p| !reuse.contains(*p))
        .cloned()
        .collect();
    changes.insert(MANIFEST.into());
    let manifest = serde_json::to_vec_pretty(&Manifest {
        format_version: 1,
        files: desired.clone(),
    })?;
    for path in &changes {
        let previous = output.join(path);
        if previous.is_file() {
            let target = backup.path().join("files").join(path);
            fs::create_dir_all(target.parent().unwrap())?;
            if fs::hard_link(&previous, &target).is_err() {
                fs::copy(previous, target)?;
            }
        }
        if let Some(bytes) = artifacts.get(path) {
            write_file(stage, path, bytes)?;
            stats.written += 1;
        }
    }
    write_file(stage, MANIFEST, &manifest)?;
    let transaction = Transaction {
        backup: backup.path().to_owned(),
        stage: stage.to_owned(),
        changes: Some(changes.iter().cloned().collect()),
        committed_manifest: Some(digest(&manifest)),
    };
    let mut journal = tempfile::NamedTempFile::new_in(output.parent().unwrap())?;
    use std::io::Write;
    journal.write_all(&serde_json::to_vec(&transaction)?)?;
    journal.as_file().sync_all()?;
    journal.persist(journal_path)?;
    let result = (|| -> Result<()> {
        for path in changes.iter().filter(|p| p.as_str() != MANIFEST) {
            let target = output.join(path);
            if desired.contains_key(path) {
                fs::create_dir_all(target.parent().unwrap())?;
                fs::rename(stage.join(path), target)?;
            } else if target.is_file() {
                fs::remove_file(target)?;
            }
        }
        fs::rename(stage.join(MANIFEST), output.join(MANIFEST))?;
        let mut committed = fs::File::create(backup.path().join("committed"))?;
        committed.write_all(digest(&manifest).as_bytes())?;
        committed.sync_all()?;
        Ok(())
    })();
    if let Err(error) = result {
        if let Err(restore) = recover(output, journal_path) {
            let location = backup.keep();
            anyhow::bail!(
                "publication failed: {error}; recovery failed: {restore}; backups retained at {}",
                location.display()
            );
        }
        return Err(error).context("publish changed files");
    }
    if let Err(error) = fs::remove_file(journal_path) {
        let location = backup.keep();
        return Err(error).with_context(|| {
            format!(
                "remove publication journal; backups retained at {}",
                location.display()
            )
        });
    }
    Ok(stats)
}

#[derive(Serialize, Deserialize)]
struct Transaction {
    backup: PathBuf,
    stage: PathBuf,
    #[serde(default)]
    changes: Option<Vec<String>>,
    #[serde(default)]
    committed_manifest: Option<String>,
}
fn recover(output: &Path, journal: &Path) -> Result<()> {
    if !journal.exists() {
        return Ok(());
    }
    ensure!(
        !fs::symlink_metadata(journal)?.file_type().is_symlink(),
        "publication journal cannot be a symlink"
    );
    let transaction: Transaction = serde_json::from_slice(&fs::read(journal)?)
        .context("read interrupted publication journal")?;
    let parent = output.parent().unwrap();
    for (path, prefix) in [
        (&transaction.backup, ".grain-backup-"),
        (&transaction.stage, ".grain-stage-"),
    ] {
        ensure!(
            path.parent() == Some(parent)
                && path
                    .file_name()
                    .is_some_and(|n| n.to_string_lossy().starts_with(prefix)),
            "invalid publication recovery path"
        );
        if path.exists() {
            ensure!(
                !fs::symlink_metadata(path)?.file_type().is_symlink(),
                "recovery path cannot be a symlink"
            );
        }
    }
    if let Some(changes) = &transaction.changes {
        ensure!(
            changes.iter().all(|p| valid_artifact(p)),
            "invalid recovery file path"
        );
        let committed = fs::read(output.join(MANIFEST)).ok().map(|b| digest(&b));
        let marker = fs::read_to_string(transaction.backup.join("committed")).ok();
        if marker != transaction.committed_manifest || committed != transaction.committed_manifest {
            for path in changes {
                let original = transaction.backup.join("files").join(path);
                let destination = output.join(path);
                if original.is_file() {
                    fs::create_dir_all(destination.parent().unwrap())?;
                    fs::rename(original, &destination)?;
                } else if destination.is_file() {
                    fs::remove_file(destination)?;
                }
            }
        }
    } else {
        let previous = transaction.backup.join("previous");
        if !output.exists() && previous.exists() {
            fs::rename(previous, output).context("restore interrupted publication")?;
        }
    }
    for path in [transaction.backup, transaction.stage] {
        if path.exists() {
            fs::remove_dir_all(path)?;
        }
    }
    fs::remove_file(journal)?;
    Ok(())
}

fn write_file(root: &Path, path: &str, bytes: &[u8]) -> Result<()> {
    let target = root.join(path);
    fs::create_dir_all(target.parent().unwrap())?;
    fs::write(&target, bytes).with_context(|| format!("write {}", target.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn publishing_removes_stale_owned_files_and_retains_unrelated_files() {
        let dir = tempfile::tempdir().unwrap();
        let output = dir.path().join("out");
        publish(
            &output,
            &BTreeMap::from([("old.html".into(), b"old".to_vec())]),
        )
        .unwrap();
        fs::write(output.join("CNAME"), "example.com").unwrap();
        publish(
            &output,
            &BTreeMap::from([("new.html".into(), b"new".to_vec())]),
        )
        .unwrap();
        assert!(!output.join("old.html").exists());
        assert!(output.join("CNAME").exists());
        fs::write(output.join("new.html"), "user edit").unwrap();
        assert!(publish(&output, &BTreeMap::new()).is_err());
        assert_eq!(
            fs::read_to_string(output.join("new.html")).unwrap(),
            "user edit"
        );
    }
    #[test]
    fn interrupted_directory_swap_recovers_previous_generation_and_unowned_files() {
        let dir = tempfile::tempdir().unwrap();
        let output = dir.path().join("out");
        publish(
            &output,
            &BTreeMap::from([("index.html".into(), b"old".to_vec())]),
        )
        .unwrap();
        fs::write(output.join("CNAME"), "docs.example.com").unwrap();
        let backup = tempfile::Builder::new()
            .prefix(".grain-backup-")
            .tempdir_in(dir.path())
            .unwrap()
            .keep();
        let stage = tempfile::Builder::new()
            .prefix(".grain-stage-")
            .tempdir_in(dir.path())
            .unwrap()
            .keep();
        fs::rename(&output, backup.join("previous")).unwrap();
        fs::write(stage.join("index.html"), "incomplete").unwrap();
        let journal = dir.path().join(format!(
            ".grain-{}.transaction.json",
            &digest(output.as_os_str().as_encoded_bytes())[..16]
        ));
        fs::write(
            &journal,
            serde_json::to_vec(&Transaction {
                backup: backup.clone(),
                stage: stage.clone(),
                changes: None,
                committed_manifest: None,
            })
            .unwrap(),
        )
        .unwrap();
        publish(
            &output,
            &BTreeMap::from([("index.html".into(), b"new".to_vec())]),
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(output.join("index.html")).unwrap(),
            "new"
        );
        assert_eq!(
            fs::read_to_string(output.join("CNAME")).unwrap(),
            "docs.example.com"
        );
        assert!(!journal.exists() && !backup.exists() && !stage.exists());
    }
    #[test]
    fn changed_file_publication_rolls_back_a_late_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let output = dir.path().join("out");
        let original = BTreeMap::from([
            ("a.html".into(), b"old".to_vec()),
            ("stable.html".into(), b"stable".to_vec()),
        ]);
        publish(&output, &original).unwrap();
        fs::write(output.join("z-conflict"), "unowned").unwrap();
        let mut next = original.clone();
        next.insert("a.html".into(), b"new".to_vec());
        next.insert("z-conflict/index.html".into(), b"new".to_vec());
        assert!(publish(&output, &next).is_err());
        assert_eq!(fs::read(output.join("a.html")).unwrap(), b"old");
        assert_eq!(
            fs::read_to_string(output.join("z-conflict")).unwrap(),
            "unowned"
        );
        assert_eq!(publish(&output, &original).unwrap().written, 0);
    }
    #[test]
    fn interrupted_changed_files_restore_the_previous_manifest_and_content() {
        let dir = tempfile::tempdir().unwrap();
        let output = dir.path().join("out");
        let original = BTreeMap::from([
            ("a.html".into(), b"old".to_vec()),
            ("stable.html".into(), b"stable".to_vec()),
        ]);
        publish(&output, &original).unwrap();
        let backup = tempfile::Builder::new()
            .prefix(".grain-backup-")
            .tempdir_in(dir.path())
            .unwrap()
            .keep();
        let stage = tempfile::Builder::new()
            .prefix(".grain-stage-")
            .tempdir_in(dir.path())
            .unwrap()
            .keep();
        fs::create_dir(backup.join("files")).unwrap();
        for path in ["a.html", MANIFEST] {
            fs::copy(output.join(path), backup.join("files").join(path)).unwrap();
        }
        fs::write(output.join("a.html"), "half-written generation").unwrap();
        fs::write(output.join("added.html"), "new").unwrap();
        let journal = dir.path().join(format!(
            ".grain-{}.transaction.json",
            &digest(output.as_os_str().as_encoded_bytes())[..16]
        ));
        let transaction = Transaction {
            backup,
            stage,
            changes: Some(vec!["a.html".into(), "added.html".into(), MANIFEST.into()]),
            committed_manifest: Some("future manifest".into()),
        };
        fs::write(&journal, serde_json::to_vec(&transaction).unwrap()).unwrap();
        assert_eq!(publish(&output, &original).unwrap().written, 0);
        assert_eq!(fs::read(output.join("a.html")).unwrap(), b"old");
        assert!(!output.join("added.html").exists());
    }
    #[test]
    fn output_ownership_and_path_checks_fail_closed() {
        let dir = tempfile::tempdir().unwrap();
        let output = dir.path().join("out");
        fs::create_dir(&output).unwrap();
        fs::write(output.join("personal.txt"), "keep").unwrap();
        assert!(publish(&output, &BTreeMap::new()).is_err());
        assert!(!valid_artifact("../escape"));
        assert!(!valid_artifact("/escape"));
        assert!(validate_output(dir.path(), &output).is_err());
    }
}
